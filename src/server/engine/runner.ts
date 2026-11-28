import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import type { Project, RoleAssignment, RoleId, Run, Settings, TaskId, Ticket } from '../../shared/types.ts';
import { accountKey, isLimited, limitedUntil, looksLikeLimit, markLimited, recordRun } from '../agents/accounts.ts';
import { explainFailure } from '../agents/explain.ts';
import { chainFor, getAdapter, getSettings } from '../agents/registry.ts';
import { emit } from '../core/events.ts';
import { appendRunLog, saveProject } from '../core/store.ts';
import { commitAll, enforcePathRule, headSha, uncommitTo, type PathRule } from './git.ts';
import { buildPrompt } from './playbook.ts';

let counter = 0;
const newRunId = () => `r${Date.now().toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}`;

/** The approved contract. Only the specification tasks may touch these. */
export const SPEC_FILES = ['docs/spec.md', 'docs/examples.json', 'docs/spec-examples.md'];
export const ACCEPTANCE_DIR = 'acceptance/';
/** The only files the technical writer may write. */
export const GUIDE_FILES = ['README.md', 'docs/user-guide.md', 'docs/admin-guide.md', 'docs/developer-guide.md'];
export const ESCALATION_FILE = '.harness/tmp/escalation.json';

/**
 * What each task is allowed to change in the workspace. After the
 * specification is approved, nobody but the amendment task can change it, and
 * only the tester can change acceptance tests.
 */
function pathRuleFor(task: TaskId, ticket?: Ticket): PathRule {
  const contract = [...SPEC_FILES, ACCEPTANCE_DIR];
  switch (task) {
    case 'questions':
    case 'plan':
    case 'review':
    case 'spec_business':
    case 'spec_risk':
    case 'spec_feasibility':
    case 'spec_questions':
      return { allow: [] };
    case 'brief':
      return { allow: ['docs/brief.md', 'docs/glossary.md'] };
    case 'spec':
    case 'spec_amend':
      return { allow: ['docs/spec.md', 'docs/examples.json', 'docs/glossary.md'] };
    case 'acceptance':
      return { allow: [ACCEPTANCE_DIR] };
    case 'security':
      return { allow: ['docs/security-report.md'] };
    case 'pentest':
      return { allow: ['docs/pentest-report.md'] };
    case 'ux_design':
      return { allow: ['docs/ux.md'] };
    case 'docs_write':
      return { allow: GUIDE_FILES };
    case 'docs_check':
      return { allow: [] }; // the checker follows the guides; it does not edit them or the product
    case 'persona_test':
    case 'ux_test':
      return { allow: [] }; // testers report; they never change the product
    case 'verify_fix':
      return { deny: ['.harness/', ...contract] };
    case 'architecture':
      return { deny: contract };
    case 'arch_review':
      return { allow: [] }; // the review proposes; it changes nothing
    case 'implement':
    case 'refactor':
    case 'fix':
      return { allow: ticket?.allowedPaths.length ? ticket.allowedPaths : undefined, deny: ['.harness/', ...contract] };
    case 'security_fix':
      return { deny: ['.harness/', ...contract] };
  }
}

export interface AgentJob {
  role: RoleId;
  task: TaskId;
  vars?: Record<string, string>;
  ticket?: Ticket;
  /** Workspace-relative file the agent must write its structured result to. */
  outputFile?: string;
  /** Persona name, for persona test tasks. */
  persona?: string;
  /** Interview round number, for question tasks. */
  round?: number;
  /** Extra text added to the end of the instructions (used when retrying). */
  appendix?: string;
}

export function persist(project: Project): void {
  saveProject(project);
  emit({ type: 'project', projectId: project.id });
}

/**
 * Run one task with the role's assigned account. If that account has reached
 * its usage limit, rest it and carry on with the next one in the role's chain.
 */
export async function runAgent(project: Project, job: AgentJob): Promise<Run> {
  const settings = getSettings();
  const chain = chainFor(job.role, project.demo, settings);
  const usable = chain.filter((a) => !isLimited(a));
  for (const assignment of usable) {
    const outcome = await runOnce(project, job, assignment, settings);
    if (!outcome.limited) return outcome.run;
  }
  const resets = chain.map((a) => limitedUntil(a)).filter((d): d is Date => d !== undefined).sort((x, y) => x.getTime() - y.getTime())[0];
  throw new Error(
    `Every account assigned to the ${job.role} role has reached its usage limit.` +
      (resets ? ` The earliest is expected back at ${resets.toLocaleString()}.` : '') +
      ' Press Retry after that, or add another account for this role under Agents & settings.',
  );
}

async function runOnce(project: Project, job: AgentJob, assignment: RoleAssignment, settings: Settings): Promise<{ run: Run; limited: boolean }> {
  const adapter = getAdapter(assignment.agent, settings);
  const profile = settings.profiles.find((p) => p.id === assignment.profile && p.agent === assignment.agent);
  const run: Run = {
    id: newRunId(),
    role: job.role,
    task: job.task,
    agent: assignment.agent,
    model: assignment.model || undefined,
    profile: profile?.label,
    ticketId: job.ticket?.id,
    startedAt: new Date().toISOString(),
    status: 'running',
  };
  project.runs.push(run);
  persist(project);

  let tail = '';
  const log = (chunk: string) => {
    tail = (tail + chunk).slice(-4000);
    appendRunLog(project.id, run.id, chunk);
    emit({ type: 'log', projectId: project.id, runId: run.id, chunk });
  };

  const tmpDir = path.join(project.workspace, '.harness', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const promptFile = `.harness/tmp/prompt-${run.id}.md`;
  const vars = { projectName: project.name, idea: project.idea, outputFile: job.outputFile ?? '', ...job.vars };
  fs.writeFileSync(path.join(project.workspace, promptFile), buildPrompt(job.role, job.task, vars, settings.agentVoice) + (job.appendix ? `\n---\n\n${job.appendix}\n` : ''));
  if (job.outputFile) fs.rmSync(path.join(project.workspace, job.outputFile), { force: true });
  // Work left uncommitted by an earlier step must not be judged by this task's
  // path rule, so it is checkpointed first. The rule then only sees this run's changes.
  await commitAll(project.workspace, 'chore: checkpoint before agent run');
  const before = await headSha(project.workspace);
  const started = Date.now();

  try {
    const result = await adapter.run({
      cwd: project.workspace,
      promptFile,
      task: job.task,
      model: assignment.model,
      timeoutMs: settings.runTimeoutMinutes * 60_000,
      env: profile?.env ?? {},
      onOutput: log,
      ctx: { projectName: project.name, idea: project.idea, ticket: job.ticket, outputFile: job.outputFile, round: job.round, persona: job.persona },
    });
    run.usage = result.usage;
    recordRun(assignment, (Date.now() - started) / 1000, result.usage, result.limit);

    // Whatever happened, the agent's changes are checked against the task's path rule.
    if (await uncommitTo(project.workspace, before)) log('\n[harness] The agent committed on its own; the commit was undone so its changes could be checked.\n');
    const reverted = await enforcePathRule(project.workspace, pathRuleFor(job.task, job.ticket));
    if (reverted.length > 0) {
      run.note = `Reverted changes outside this task's permitted paths: ${reverted.join(', ')}`;
      run.reverted = reverted;
      log(`\n[harness] ${run.note}\n`);
    }

    if (result.limit?.limited || looksLikeLimit(result.exitCode, tail)) {
      const until = result.limit?.resetsAt && result.limit.resetsAt > new Date() ? result.limit.resetsAt : new Date(Date.now() + settings.limitCooldownMinutes * 60_000);
      markLimited(assignment, until);
      run.status = 'error';
      run.note = `Usage limit reached on ${accountKey(assignment)}. Resting this account until ${until.toLocaleString()} and switching to the next one.`;
      log(`\n[harness] ${run.note}\n`);
      return { run, limited: true };
    }
    if (result.timedOut) throw new Error(`The ${adapter.id} agent ran longer than ${settings.runTimeoutMinutes} minutes and was stopped.`);
    if (result.exitCode !== 0) throw new Error(explainFailure(adapter.id, tail, assignment.model) ?? `The ${adapter.id} agent exited with an error (code ${result.exitCode}). Open the run log for details.`);
    run.status = 'ok';
    return { run, limited: false };
  } catch (err) {
    run.status = 'error';
    run.note = err instanceof Error ? err.message : String(err);
    log(`\n[harness] ${run.note}\n`);
    throw err;
  } finally {
    run.endedAt = new Date().toISOString();
    persist(project);
  }
}

/** Run an agent that must produce a JSON file, and validate it. One retry on bad output. */
export async function runAgentForJson<T>(project: Project, job: AgentJob & { outputFile: string }, schema: z.ZodType<T>): Promise<T> {
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    await runAgent(project, lastError ? { ...job, appendix: `Your previous output was rejected for this reason. Correct it:\n\n${lastError.slice(0, 1500)}` } : job);
    const file = path.join(project.workspace, job.outputFile);
    try {
      const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (parsed.success) return parsed.data;
      lastError = parsed.error.message;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(`The ${job.role} agent did not produce a valid ${job.outputFile} after two tries: ${lastError.slice(0, 500)}`);
}
