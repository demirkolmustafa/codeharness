import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentId, Discipline, Example, Project, Ticket, Usage } from '../../shared/types.ts';
import { recordRun } from '../agents/accounts.ts';
import { agentEnv } from '../agents/env.ts';
import { getAdapter, getSettings } from '../agents/registry.ts';
import { emit } from '../core/events.ts';
import { HOME, verifyDir } from '../core/store.ts';
import { verifyCommit } from './checks.ts';
import { checkoutClean, commitAll, enforcePathRule, headSha, removeClean, uncommitTo } from './git.ts';
import { buildPrompt, playbookFingerprint } from './playbook.ts';
import { ESCALATION_FILE, pathRuleFor } from './runner.ts';

// An eval is a piece of your own finished work, kept as a repeatable test:
// the exact commit a ticket started from (with its acceptance tests already
// written), the ticket's instructions, and the project's own checks as the
// judge. Running it again from a clean checkout under a different model,
// prompt or account shows whether that change makes the developer agent
// better or worse at your kind of work, instead of guessing.
//
// Each run is one attempt with no repairs, so the pass rate measures how often
// the agent gets it right first time.

export interface EvalCase {
  id: string;
  name: string;
  projectId: string;
  /** The project's git repository, which holds the starting commit. */
  repo: string;
  startSha: string;
  demo: boolean;
  idea: string;
  ticket: Pick<Ticket, 'id' | 'title' | 'description' | 'examples' | 'allowedPaths' | 'discipline' | 'kind'>;
  examples: Example[];
  /** The QA engineer's test files at the time, which the developer may not change. */
  protectedTests?: string[];
  createdAt: string;
}

export interface EvalResult {
  caseId: string;
  at: string;
  /** What was being tested: tool, model, account, voice and a fingerprint of the instructions. */
  config: string;
  ok: boolean;
  seconds: number;
  tokens: number;
  costUsd: number;
  /** Checks that failed, by name. */
  failed: string[];
  /** The agent stopped to ask for a decision instead of finishing. */
  askedForHelp: boolean;
  /** Files it tried to change that the ticket did not permit. */
  outOfBounds: number;
  note?: string;
}

const casesDir = () => path.join(HOME, 'evals', 'cases');
const resultsFile = () => path.join(HOME, 'evals', 'results.jsonl');

/** Keep a merged ticket as an eval case. Only tickets with examples have a judge, so only those are kept. */
export function captureEval(project: Project, ticket: Ticket, startSha: string | undefined): void {
  if (!startSha || ticket.kind === 'refactor' || ticket.examples.length === 0) return;
  const c: EvalCase = {
    id: `${project.id}-${ticket.id}`.toLowerCase(),
    name: `${project.name}: ${ticket.id} ${ticket.title}`,
    projectId: project.id,
    repo: project.workspace,
    startSha,
    demo: project.demo,
    idea: project.idea,
    ticket: { id: ticket.id, title: ticket.title, description: ticket.description, examples: ticket.examples, allowedPaths: ticket.allowedPaths, discipline: ticket.discipline, kind: ticket.kind },
    examples: project.examples.filter((e) => ticket.examples.includes(e.id)),
    protectedTests: project.protectedTests ?? [],
    createdAt: new Date().toISOString(),
  };
  fs.mkdirSync(casesDir(), { recursive: true });
  fs.writeFileSync(path.join(casesDir(), `${c.id}.json`), JSON.stringify(c, null, 2));
}

export function listCases(): EvalCase[] {
  if (!fs.existsSync(casesDir())) return [];
  return fs.readdirSync(casesDir()).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try { return [JSON.parse(fs.readFileSync(path.join(casesDir(), f), 'utf8')) as EvalCase]; } catch { return []; }
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function listResults(): EvalResult[] {
  try {
    return fs.readFileSync(resultsFile(), 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as EvalResult]; } catch { return []; } });
  } catch {
    return [];
  }
}

export interface EvalSummary {
  config: string;
  runs: number;
  passed: number;
  medianSeconds: number;
  averageTokens: number;
  askedForHelp: number;
  lastRun: string;
}

/** Results for one case grouped by what was being tested, newest configuration first. */
export function summarise(caseId: string, results = listResults()): EvalSummary[] {
  const groups = new Map<string, EvalResult[]>();
  for (const r of results) if (r.caseId === caseId) groups.set(r.config, [...(groups.get(r.config) ?? []), r]);
  return [...groups.entries()].map(([config, rs]) => {
    const times = rs.map((r) => r.seconds).sort((a, b) => a - b);
    return { config, runs: rs.length, passed: rs.filter((r) => r.ok).length, medianSeconds: Math.round(times[Math.floor((times.length - 1) / 2)] ?? 0), averageTokens: Math.round(rs.reduce((s, r) => s + r.tokens, 0) / rs.length), askedForHelp: rs.filter((r) => r.askedForHelp).length, lastRun: rs.at(-1)!.at };
  }).sort((a, b) => b.lastRun.localeCompare(a.lastRun));
}

const examplesText = (examples: Example[]) => examples.map((e) => `- **${e.id}** ${e.title}\n  - Given ${e.given}\n  - When ${e.when}\n  - Then ${e.then}`).join('\n');

let counter = 0;

/** One attempt at one case, from a clean checkout of its starting commit, judged by the project's own checks. */
export async function runEvalOnce(c: EvalCase): Promise<EvalResult> {
  const settings = getSettings();
  const role: Discipline = c.ticket.discipline;
  const assignment = c.demo ? { agent: 'mock' as AgentId, model: '', profile: '' } : settings.roles[role];
  const profile = settings.profiles.find((p) => p.id === assignment.profile && p.agent === assignment.agent);
  const config = [assignment.agent, assignment.model || 'default model', profile?.label, `${settings.agentVoice} voice`, `instructions ${playbookFingerprint(role, 'implement')}`].filter(Boolean).join(' · ');
  const dir = path.join(HOME, 'evals', 'work', `${c.id}-${process.pid}-${counter++}`);
  const started = Date.now();
  const base: EvalResult = { caseId: c.id, at: new Date().toISOString(), config, ok: false, seconds: 0, tokens: 0, costUsd: 0, failed: [], askedForHelp: false, outOfBounds: 0 };
  let usage: Usage | undefined;
  try {
    if (!fs.existsSync(path.join(c.repo, '.git'))) throw new Error('The project folder this case came from no longer exists.');
    await checkoutClean(c.repo, c.startSha, dir);
    fs.mkdirSync(path.join(dir, '.harness', 'tmp'), { recursive: true });
    const ticket = { ...c.ticket, acceptance: [], dependsOn: [], sensitive: false, status: 'in_progress', attempts: 0 } as Ticket;
    const vars = {
      projectName: c.name, idea: c.idea, outputFile: '', problem: '',
      ticketId: ticket.id, ticketTitle: ticket.title, ticketDescription: ticket.description, ticketAcceptance: '',
      ticketExamples: examplesText(c.examples), ticketPaths: ticket.allowedPaths.map((p) => `- \`${p}\``).join('\n'),
    };
    fs.writeFileSync(path.join(dir, '.harness/tmp/prompt-eval.md'), buildPrompt(role, 'implement', vars, settings.agentVoice));
    const before = await headSha(dir);
    const result = await getAdapter(assignment.agent, settings).run({
      cwd: dir, promptFile: '.harness/tmp/prompt-eval.md', task: 'implement', model: assignment.model,
      timeoutMs: settings.runTimeoutMinutes * 60_000, env: profile?.env ?? {},
      baseEnv: agentEnv(assignment.agent, process.env, settings.shieldCredentials, settings.passThroughEnv).env,
      onOutput: () => {}, ctx: { projectName: c.name, idea: c.idea, ticket },
    });
    usage = result.usage;
    recordRun(assignment, (Date.now() - started) / 1000, result.usage, result.limit);
    await uncommitTo(dir, before);
    base.outOfBounds = (await enforcePathRule(dir, pathRuleFor('implement', ticket, c.protectedTests ?? ['acceptance/']))).length;
    base.askedForHelp = fs.existsSync(path.join(dir, ESCALATION_FILE));
    if (result.timedOut) throw new Error('The agent ran out of time.');
    if (result.exitCode !== 0) throw new Error(`The agent exited with an error (code ${result.exitCode}).`);
    if (base.askedForHelp) throw new Error('The agent stopped to ask for a decision.');
    if (!(await commitAll(dir, 'eval attempt'))) throw new Error('The agent changed nothing.');
    const v = await verifyCommit(c.repo, await headSha(dir), verifyDir('evals'));
    base.ok = v.ok;
    base.failed = v.results.filter((r) => !r.ok).map((r) => r.name);
  } catch (err) {
    base.note = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  } finally {
    await removeClean(c.repo, dir).catch(() => undefined);
  }
  base.seconds = Math.round((Date.now() - started) / 1000);
  base.tokens = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  base.costUsd = usage?.costUsd ?? 0;
  fs.mkdirSync(path.dirname(resultsFile()), { recursive: true });
  fs.appendFileSync(resultsFile(), `${JSON.stringify(base)}\n`);
  return base;
}

export interface EvalJob {
  caseId: string;
  done: number;
  total: number;
}
let job: EvalJob | undefined;
let finished: Promise<void> = Promise.resolve();

export const currentJob = () => job;
export const whenEvalsDone = () => finished;

/** Run a case several times in the background, one after another. Only one job runs at a time. */
export function startEval(caseId: string, repeats: number): EvalJob {
  if (job) throw new Error('An eval is already running. Wait for it to finish.');
  const c = listCases().find((x) => x.id === caseId);
  if (!c) throw new Error('Eval case not found.');
  const current: EvalJob = (job = { caseId, done: 0, total: repeats });
  finished = (async () => {
    try {
      for (let i = 0; i < repeats; i++) {
        await runEvalOnce(c);
        current.done++;
        emit({ type: 'evals' });
      }
    } finally {
      job = undefined;
      emit({ type: 'evals' });
    }
  })();
  return current;
}
