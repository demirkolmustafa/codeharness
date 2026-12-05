import { readLimits } from '../agents/claudeUsage.ts';
import { providerEnv } from '../agents/providers.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { STAGE_INFO } from '../../shared/pipeline.ts';
import { CAN_ASK_OWNER, CAN_WITHHOLD_ACTIONS, DEFAULT_TOOLS, looksLikeSignIn, TOOL_AGENTS } from '../../shared/tools.ts';
import { browserServer, ownerServer, type RunLink } from '../tools/browser.ts';
import { askAndWait, closeRun, mayChange, openRun, waitMs } from './approvals.ts';
import { keyNames, keysFile, scrubber } from '../core/vault.ts';
import { selfHosts, selfUrl } from '../core/self.ts';
import { reference } from './playbook.ts';
import type { McpServer } from '../agents/adapter.ts';
import { redact } from '../../shared/redact.ts';
import { pathsOverlap } from '../../shared/paths.ts';
import { ROLE_INFO } from '../../shared/pipeline.ts';
import type { HandoffNote, DiaryLine, Wait, Tier, Project, RoleAssignment, RoleId, Run, RunVisit, Settings, TaskId, Ticket } from '../../shared/types.ts';
import { accountKey, fullestWindow, isLimited, limitedUntil, clearGeneralLimit, looksLikeLimit, markLimited, nextReset, recordLimits, recordRun, scopeOfWindow } from '../agents/accounts.ts';
import { explainFailure } from '../agents/explain.ts';
import { chainFor, getAdapter, getSettings } from '../agents/registry.ts';
import { emit } from '../core/events.ts';
import { agentEnv } from '../agents/env.ts';
import { shotsDir, visitsFile, appendRunLog, journal, saveProject } from '../core/store.ts';
import { commitAll, enforcePathRule, headSha, protectScratch, uncommitTo, type PathRule } from './git.ts';
import { buildPrompt } from './playbook.ts';

let counter = 0;
const newRunId = () => `r${Date.now().toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}`;

/** The approved contract. Only the specification tasks may touch these. */
export const SPEC_FILES = ['docs/spec.md', 'docs/examples.json', 'docs/spec-examples.md'];
export const ACCEPTANCE_DIR = 'acceptance/';
/** The only files the technical writer may write. */
/** The pictures an agent took with its browser in one run, oldest first. At most the last twelve are shown. */
export function shotsOf(projectId: string, runId: string): string[] {
  try {
    return fs.readdirSync(shotsDir(projectId, runId)).filter((f) => /\.(png|jpe?g)$/.test(f)).sort().slice(-12);
  } catch {
    return [];
  }
}

/**
 * Where an agent's browser really went during one run, site by site. Read from
 * what the guard on that browser wrote down, so it is the harness's own count
 * and not the agent's account of it.
 */
export function visitsOf(projectId: string, runId: string): RunVisit[] {
  let lines: string[];
  try {
    lines = fs.readFileSync(visitsFile(projectId, runId), 'utf8').split('\n');
  } catch {
    return [];
  }
  const sites = new Map<string, RunVisit>();
  for (const line of lines) {
    let e: { kind?: string; host?: string; path?: string; status?: number };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (!e.host || typeof e.host !== 'string') continue;
    const v = sites.get(e.host) ?? { host: e.host.slice(0, 120), pages: 0, walls: 0, blocked: 0, changes: 0 };
    if (e.kind === 'page' && typeof e.status === 'number' && ((e.status >= 200 && e.status < 300) || e.status === 304)) {
      v.pages++;
      if (looksLikeSignIn(String(e.path ?? ''))) v.walls++;
    } else if (e.kind === 'blocked') v.blocked++;
    else if (e.kind === 'change') v.changes++;
    sites.set(e.host, v);
  }
  return [...sites.values()].filter((v) => v.pages + v.blocked + v.changes > 0).slice(0, 30);
}

/** The steps that try the real thing. Only these are handed the owner's keys for outside services. */
const KEY_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['real_look', 'live_check']);
const KEYS_FILE = '.harness/tmp/real.env';

/**
 * The signed-in browser profile can be open in one browser at a time, so the
 * agents that are handed it take turns. Each waits for the one before.
 */
let browserTurn: Promise<unknown> = Promise.resolve();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = browserTurn.then(work, work);
  browserTurn = mine.catch(() => undefined);
  return mine;
}

/** The steps that exist to look things up. Only these are let onto the web. */
const WEB_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['market_products', 'market_opensource', 'market_practice', 'research']);

const NOTES_FILE = '.harness/tmp/notes.md';
/** Repairs made outside any ticket. Their notes are kept with the project and handed to the next repair. */
const REPAIR_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['verify_fix', 'security_fix', 'pr_fix']);
const TICKET_TASKS: ReadonlySet<TaskId> = new Set<TaskId>(['implement', 'fix', 'refactor', 'polish']);

/** What the agent left for the next person, with anything that looks like a secret taken out. Empty if it left nothing. */
function readNotes(dir: string): string {
  try {
    return redact(fs.readFileSync(path.join(dir, NOTES_FILE), 'utf8')).trim().slice(0, 3000);
  } catch {
    return '';
  }
}

const noteText = (n: HandoffNote) => `From the ${ROLE_INFO[n.role].title.toLowerCase()} who worked on ${n.ticketId ? `ticket ${n.ticketId}` : `the ${n.stage ?? 'earlier'} stage`} (${n.at.slice(0, 10)}):\n\n${n.text}`;

/**
 * The notes earlier agents left that bear on this job: the same ticket's
 * earlier attempts, other tickets that touched the same files (which is how a
 * later version learns from the first), and earlier repairs. They are one
 * agent's own account, so they are handed over marked as such, beside the
 * facts the harness recorded itself.
 */
export function notesFor(project: Project, job: Pick<AgentJob, 'task' | 'ticket'>): string {
  let notes: HandoffNote[] = [];
  if (job.ticket && TICKET_TASKS.has(job.task)) {
    const own = (job.ticket.notes ?? []).slice(-2);
    const near = project.tickets
      .filter((t) => t !== job.ticket && t.notes?.length && pathsOverlap(t.allowedPaths, job.ticket!.allowedPaths))
      .map((t) => t.notes!.at(-1)!)
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-3);
    notes = [...near, ...own];
  } else if (REPAIR_TASKS.has(job.task)) {
    notes = (project.repairNotes ?? []).slice(-3);
  }
  if (notes.length === 0) return '';
  return `# Notes left for you by those who worked on this before\n\nThese are their own account of what they did, ruled out and would try next. They save you from repeating their dead ends. They are not verified: where a note and the code disagree, the code is right.\n\n${notes.map(noteText).join('\n\n---\n\n')}`;
}

const DIARY_FILE = '.harness/tmp/diary.md';
/** Where each agent that is working right now works, so its diary can be read while it runs. Kept in memory only. */
const runDirs = new Map<string, string>();

/** The plain-language lines an agent wrote about what it is trying and seeing. Anything else in the file is ignored. */
export function readDiary(dir: string): DiaryLine[] {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, DIARY_FILE), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(?:[-*]\s*)?(TRY|SAW|PROBLEM)\s*:\s*(.+?)\s*$/i.exec(line);
    return m ? [{ kind: m[1]!.toLowerCase() as DiaryLine['kind'], text: m[2]!.slice(0, 400) }] : [];
  }).slice(-80);
}

/** The diary of a run: read from where the agent works while it runs, from the record afterwards. */
export const diaryOf = (project: Project, runId: string): DiaryLine[] => {
  if (!runDirs.has(runId)) return project.runs.find((r) => r.id === runId)?.diary ?? [];
  const scrub = scrubber(project.id);
  return readDiary(runDirs.get(runId)!).map((d) => ({ ...d, text: scrub.text(d.text) }));
};

export const GUIDE_FILES = ['README.md', 'docs/user-guide.md', 'docs/admin-guide.md', 'docs/developer-guide.md', 'AGENTS.md'];
export const ESCALATION_FILE = '.harness/tmp/escalation.json';

/**
 * What each task is allowed to change in the workspace. After the
 * specification is approved, nobody but the amendment task can change it.
 *
 * Acceptance tests: the test files the QA engineer wrote (`protectedTests`)
 * can never be changed by a developer. The rest of the acceptance folder is
 * not blanket-forbidden, because the ticket that sets a project up
 * legitimately builds shared test support there (helpers, fixtures, a fake of
 * an outside service). A developer may touch that only where its ticket lists it.
 */
export function pathRuleFor(task: TaskId, ticket?: Ticket, protectedTests: string[] = []): PathRule {
  const contract = [...SPEC_FILES, ...protectedTests];
  switch (task) {
    case 'questions':
    case 'plan':
    case 'review':
    case 'spec_business':
    case 'spec_risk':
    case 'spec_feasibility':
    case 'spec_questions':
    case 'ideas':
    case 'idea_questions':
      return { allow: [] };
    case 'brief':
      return { allow: ['docs/brief.md', 'docs/glossary.md'] };
    case 'spec':
    case 'spec_amend':
    case 'change_spec':
      return { allow: ['docs/spec.md', 'docs/examples.json', 'docs/glossary.md'] };
    case 'acceptance':
    case 'acceptance_repair':
      return { allow: [ACCEPTANCE_DIR] };
    case 'security':
      return { allow: ['docs/security-report.md'] };
    case 'pentest':
      return { allow: ['docs/pentest-report.md'] };
    case 'readiness':
      return { allow: ['docs/readiness-report.md'] };
    case 'threat_model':
      return { allow: ['docs/threat-model.md'] };
    case 'research':
      return { allow: ['docs/research.md'] };
    case 'ux_design':
      return { allow: ['docs/ux.md'] };
    case 'docs_write':
      return { allow: GUIDE_FILES };
    case 'docs_check':
    case 'explain':
    case 'advise':
    case 'diagnose':
    case 'preflight':
    case 'env_check':
    case 'retrospective':
    case 'council_voice':
    case 'compare':
    case 'severity_check':
    case 'premortem':
    case 'change_triage':
    case 'side_tasks':
    case 'side_suggest':
    case 'blocked_report':
    case 'change_plan':
    case 'vision':
    case 'market_products':
    case 'market_opensource':
    case 'market_practice':
    case 'review_standards':
    case 'interface_design':
    case 'arch_map':
    case 'ux_screens':
      return { allow: [] }; // the checker follows the guides; it does not edit them or the product
    case 'persona_test':
    case 'ux_test':
    case 'real_look':
    case 'live_check':
    case 'outside':
      return { allow: [] }; // testers report; they never change the product
    case 'verify_fix':
    case 'pr_fix':
      return { deny: ['.harness/', ...contract] };
    case 'architecture':
    case 'change_design':
      return { deny: contract };
    case 'arch_review':
      return { allow: [] }; // the review proposes; it changes nothing
    case 'implement':
    case 'polish':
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
  /** Folder to work in, when this run has its own copy of the code. Defaults to the project workspace. */
  cwd?: string;
  /** A few words shown next to the run, when the role alone does not say what it was for. */
  label?: string;
  /** Which tier of model to use, where the tool has tiers set and the owner allows cheaper models to go first. */
  tier?: Tier;
  /** Use the role's next choice of account first, so two runs of the same task come from different models. */
  preferFallback?: boolean;
  /** Prefer an account from a different company than this one, so the work is not checked by the model that made it. */
  avoidVendor?: string;
  /** Extra environment variables for this run. */
  env?: Record<string, string>;
  /** Persona name, for persona test tasks. */
  persona?: string;
  /** Interview round number, for question tasks. */
  round?: number;
  /** Extra text added to the end of the instructions (used when retrying). */
  appendix?: string;
}

export function persist(project: Project): void {
  if (project.gate && !project.gate.id) project.gate.id = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // Keep a record of when the project was waiting for its owner or blocked, so the time can be accounted for later.
  const waiting = project.status === 'awaiting_approval' || project.status === 'awaiting_answers' || project.status === 'failed';
  const open = project.waits?.at(-1);
  const now = new Date().toISOString();
  // A second approval that follows the first without the project moving in between is still a second time the owner was needed.
  const another = project.status === 'awaiting_approval' && open?.kind === 'awaiting_approval' && !open.to && open.gateId !== undefined && open.gateId !== project.gate?.id;
  if (waiting && (!open || open.to || open.kind !== project.status || another)) {
    if (open && !open.to) open.to = now;
    const gate = project.status === 'awaiting_approval' ? project.gate : undefined;
    const why = project.status === 'failed' ? 'blocked' : project.status === 'awaiting_answers' ? 'questions' : gate?.escalation ? 'asked' : gate?.reasons?.length ? 'stopped' : 'approval';
    const what = (project.status === 'failed' ? (project.error ?? 'The work stopped with an error.') : project.status === 'awaiting_answers' ? `Questions while at the stage "${STAGE_INFO[project.stage].title}"` : (gate?.title ?? 'An approval')).replace(/\s+/g, ' ').trim().replace(/^(.{0,160})(\s.*)?$/, (_m, head: string, rest?: string) => (rest ? `${head}…` : head));
    const ticketId = gate?.ticketId ?? (project.status === 'failed' ? project.tickets.find((t) => t.status === 'blocked')?.id : undefined);
    project.waits = [...(project.waits ?? []), { kind: project.status as Wait['kind'], from: now, why, what, ticketId, gateId: gate?.id } satisfies Wait].slice(-400);
  } else if (!waiting && open && !open.to) open.to = now;
  saveProject(project);
  emit({ type: 'project', projectId: project.id });
}

/**
 * Run one task with the role's assigned account. If that account has reached
 * its usage limit, rest it and carry on with the next one in the role's chain.
 */
const lastAsked = new Map<string, number>();
const LIMITS_FRESH_MS = 10 * 60_000;

/**
 * Before choosing an account, ask the tools that can say for free how full each
 * account is. A full account is then rested without spending a run on it, and an
 * account whose limit has gone is used again without waiting out the clock.
 * Each account is asked at most once in ten minutes.
 */
export async function refreshLimits(chain: RoleAssignment[], settings: Settings, now = Date.now()): Promise<void> {
  const due = [...new Map(chain.map((a) => [accountKey(a), a])).values()].filter((a) => (a.agent === 'claude' || a.agent === 'codex') && now - (lastAsked.get(accountKey(a)) ?? 0) > LIMITS_FRESH_MS);
  await Promise.all(
    due.map(async (a) => {
      lastAsked.set(accountKey(a), now);
      const profile = settings.profiles.find((p) => p.id === a.profile && p.agent === a.agent);
      const env = { ...agentEnv(a.agent, process.env, settings.shieldCredentials, settings.passThroughEnv).env, ...profile?.env };
      const read = await readLimits(a.agent, settings.agents[a.agent as 'claude' | 'codex'].command || a.agent, env)?.catch(() => undefined);
      if (!read?.limits) return; // it could not say: carry on with what is known
      recordLimits(a, read.limits);
      // A full weekly window for one model rests that model only.
      for (const [name, w] of Object.entries(read.limits.windows ?? {})) if (scopeOfWindow(name) && w.utilization >= 1 && w.resetsAt && w.resetsAt.getTime() > now) markLimited(a, w.resetsAt, scopeOfWindow(name));
      if (read.limits.limited) markLimited(a, read.limits.resetsAt && read.limits.resetsAt.getTime() > now ? read.limits.resetsAt : new Date(now + settings.limitCooldownMinutes * 60_000));
      else clearGeneralLimit(a);
    }),
  );
}

/** Which company's model an account uses, as far as the harness can tell: the tool, or the provider named in the model for tools that host several. */
export const vendorOf = (a: Pick<RoleAssignment, 'agent' | 'model'>): string => (a.agent === 'opencode' || a.agent === 'mock' ? `${a.agent}:${a.model.includes('/') ? a.model.split('/')[0] : ''}` : a.agent);

export async function runAgent(project: Project, job: AgentJob): Promise<Run> {
  for (;;) {
    const settings = getSettings();
    let chain = chainFor(job.role, project.demo, settings);
    if (job.preferFallback && chain.length > 1) chain = [...chain.slice(1), chain[0]!];
    // Listed order is kept within each group; accounts from another company simply come first.
    if (job.avoidVendor) chain = [...chain.filter((a) => vendorOf(a) !== job.avoidVendor), ...chain.filter((a) => vendorOf(a) === job.avoidVendor)];
    if (!project.demo) await refreshLimits(chain, settings);
    for (const assignment of orderAccounts(chain.filter((a) => !isLimited(a)), chain[0]!, settings)) {
      const outcome = await runOnce(project, job, assignment, settings);
      if (!outcome.limited) return outcome.run;
    }
    // Every account for this role is resting.
    const resets = chain.map((a) => limitedUntil(a)).filter((d): d is Date => d !== undefined).sort((x, y) => x.getTime() - y.getTime())[0];
    const wait = resets ? resets.getTime() - Date.now() : undefined;
    if (settings.waitForReset && wait !== undefined && wait <= settings.maxWaitHours * 3_600_000) {
      // Wait for the earliest reset and carry on, so an unattended run finishes by itself.
      project.waiting = { until: resets!.toISOString(), reason: `Every account for the ${job.role} role has reached its usage limit.` };
      persist(project);
      await sleep(Math.max(0, wait) + 250);
      project.waiting = undefined;
      persist(project);
      continue;
    }
    throw new Error(
      `Every account assigned to the ${job.role} role has reached its usage limit.` +
        (resets ? ` The earliest is expected back at ${resets.toLocaleString()}.` : '') +
        (settings.waitForReset && resets ? ` That is longer than the ${settings.maxWaitHours} hour(s) the harness is set to wait.` : '') +
        ' Press Retry after that, or add another account for this role under Agents & settings.',
    );
  }
}

// How many agents are using each account right now.
const inUse = new Map<string, number>();

/**
 * The order in which to try a role's accounts.
 *
 * Accounts that are interchangeable with the first choice (same tool and
 * model) are ranked among themselves:
 *   1. one that is not close to a usage limit before one that is, so a run is
 *      not started on an account likely to run out partway;
 *   2. one that no other agent is using right now, so parallel agents spread out;
 *   3. the one whose allowance resets soonest, since what is unused at the reset is lost;
 *   4. the order the owner listed them in.
 * Accounts on a different tool or model come after all of those: they are a
 * fallback for when a limit is actually hit, never a way to spread load.
 */
export function orderAccounts(usable: RoleAssignment[], primary: RoleAssignment, settings: Pick<Settings, 'switchThreshold' | 'preferSoonestReset'>): RoleAssignment[] {
  const same = (a: RoleAssignment) => a.agent === primary.agent && a.model === primary.model;
  const rank = usable.filter(same).map((a, i) => ({
    a,
    i,
    near: (fullestWindow(a) ?? 0) >= settings.switchThreshold ? 1 : 0,
    busy: inUse.get(accountKey(a)) ?? 0,
    reset: settings.preferSoonestReset ? (nextReset(a)?.getTime() ?? Number.MAX_SAFE_INTEGER) : 0,
  }));
  rank.sort((x, y) => x.near - y.near || x.busy - y.busy || x.reset - y.reset || x.i - y.i);
  return [...rank.map((r) => r.a), ...usable.filter((a) => !same(a))];
}

/** How many agents are running right now, across all projects. */
export const agentsRunning = () => [...inUse.values()].reduce((a, b) => a + b, 0);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runOnce(project: Project, job: AgentJob, chosen: RoleAssignment, settings: Settings): Promise<{ run: Run; limited: boolean }> {
  // Cheaper models go first where the owner allows it and has said which model is which for this tool.
  const tiered = job.tier && settings.modelCascade !== false ? settings.tiers?.[chosen.agent]?.[job.tier] : undefined;
  const assignment: RoleAssignment = tiered ? { ...chosen, model: tiered } : chosen;
  const adapter = getAdapter(assignment.agent, settings);
  const profile = settings.profiles.find((p) => p.id === assignment.profile && p.agent === assignment.agent);
  const run: Run = {
    id: newRunId(),
    role: job.role,
    task: job.task,
    agent: assignment.agent,
    model: assignment.model || undefined,
    profile: profile?.label,
    label: job.persona ?? job.label,
    ticketId: job.ticket?.id,
    startedAt: new Date().toISOString(),
    status: 'running',
  };
  project.runs.push(run);
  persist(project);

  let tail = '';
  // The owner's keys are taken out of everything this run prints, before it is stored or shown.
  const scrub = scrubber(project.id);
  const write = (chunk: string) => {
    if (!chunk) return;
    tail = (tail + chunk).slice(-4000);
    appendRunLog(project.id, run.id, chunk);
    emit({ type: 'log', projectId: project.id, runId: run.id, chunk });
  };
  const log = (chunk: string) => write(scrub.feed(chunk));
  const flush = () => write(scrub.end());

  const dir = job.cwd ?? project.workspace;
  const tmpDir = path.join(dir, '.harness', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.rmSync(path.join(dir, DIARY_FILE), { force: true });
  fs.rmSync(path.join(dir, NOTES_FILE), { force: true });
  const handed = notesFor(project, job);
  runDirs.set(run.id, dir);
  const promptFile = `.harness/tmp/prompt-${run.id}.md`;
  const vars = { projectName: project.name, idea: project.idea, outputFile: job.outputFile ?? '', ...job.vars };
  // Tools beyond files and commands: handed only to the roles the owner chose, and only to coding tools the harness knows how to hand them to.
  const browser = settings.tools?.browser ?? DEFAULT_TOOLS.browser;
  const wanted = browser.enabled && browser.roles.includes(job.role);
  const withBrowser = wanted && TOOL_AGENTS.browser.includes(assignment.agent) && (browser.profile === 'clean' || CAN_WITHHOLD_ACTIONS.includes(assignment.agent));
  if (wanted && !withBrowser) log(`[harness] This role is set to get a browser, but ${assignment.agent} cannot be handed ${browser.profile === 'signed_in' && TOOL_AGENTS.browser.includes(assignment.agent) ? 'the signed-in one safely' : 'one by the harness yet'}. It works without.\n`);
  // The steps whose whole job is to look things up are let onto the web. Everyone else works from the project's files.
  const web = settings.webResearch !== false && WEB_TASKS.has(job.task);
  if (web) run.web = true;
  // A run with a browser gets a pass of its own. Its guard shows it when it asks whether a change is allowed right now, and so does its "ask the owner" tool.
  const link: RunLink | undefined = withBrowser ? { url: selfUrl(), self: selfHosts(), run: run.id, token: openRun(run.id, project, job.role, job.task), visits: visitsFile(project.id, run.id) } : undefined;
  const canAsk = link !== undefined && CAN_ASK_OWNER.includes(assignment.agent);
  const mcp: McpServer[] = link ? [browserServer(browser, shotsDir(project.id, run.id), project.changeHosts ?? [], link), ...(canAsk ? [ownerServer(link, waitMs())] : [])] : [];
  if (withBrowser) run.tools = ['browser'];
  // The steps that try the real thing are handed the keys the owner stored, as a file to start the product with. Nobody else is.
  const keys = KEY_TASKS.has(job.task) ? keyNames(project.id) : [];
  if (keys.length) fs.writeFileSync(path.join(dir, KEYS_FILE), keysFile(project.id), { mode: 0o600 });
  const keysNote = keys.length ? reference('tool-keys', { names: keys.map((k) => `\`${k}\``).join(', '), file: KEYS_FILE }) : '';
  const briefing = withBrowser
    ? reference('tool-browser', {
        browserProfile: browser.profile === 'signed_in' ? 'This browser is signed in to the accounts the product owner prepared for testing. Treat them as someone else\'s property: use them to see what a signed-in person sees, and leave them as you found them.' : 'This browser starts clean and signed out, and is thrown away when you finish. A page that needs a sign-in cannot be reached with it; say so in your report.',
        changeHosts: (project.changeHosts ?? []).length ? ` and on these sites, which the product owner unlocked for this project: ${project.changeHosts!.join(', ')}` : '',
        asking: canAsk
          ? 'On every other site, anything that would change something there (posting, sending, saving a setting, signing up, buying) is stopped by the harness until the product owner allows it. **Ask first:** immediately before such a step, call `ask_permission` (one of your `owner` tools) with the site, exactly what you will do, and why. The owner is shown your request and answers; the call waits for them. A person may need a few minutes: when the call comes back with STILL WAITING, call `keep_waiting` at once, and again each time, until the answer is ALLOWED, DECLINED or NO ANSWER. Never stop that wait yourself. If they allow it, do that one step and nothing more. If they decline or do not answer, leave it out, carry on with the rest, and say so in your report. Ask only for what your task really needs: most testing is done by reading and by using the product itself.'
          : 'On every other site, anything that would change something there (posting, sending, saving a setting, buying) is blocked by the harness and will simply fail. That is intended: report it as "could not be tried because changes to that site are locked", and carry on with what you can do.',
      })
    : '';
  const webNote = web ? reference('tool-web') : '';
  fs.writeFileSync(path.join(dir, promptFile), buildPrompt(job.role, job.task, vars, settings.agentVoice) + (handed ? `\n---\n\n${handed}\n` : '') + (webNote ? `\n---\n\n${webNote}\n` : '') + (briefing ? `\n---\n\n${briefing}\n` : '') + (keysNote ? `\n---\n\n${keysNote}\n` : '') + (job.appendix ? `\n---\n\n${job.appendix}\n` : ''));
  if (job.outputFile) {
    fs.rmSync(path.join(dir, job.outputFile), { force: true });
    fs.rmSync(path.join(project.workspace, job.outputFile), { force: true });
  }
  const key = accountKey(assignment);
  inUse.set(key, (inUse.get(key) ?? 0) + 1);
  // Work left uncommitted by an earlier step must not be judged by this task's
  // path rule, so it is checkpointed first. The rule then only sees this run's changes.
  await protectScratch(dir); // every time: an earlier agent may have rewritten the project's ignore file
  await commitAll(dir, 'chore: checkpoint before agent run');
  const before = await headSha(dir);
  const started = Date.now();
  const shielded = agentEnv(assignment.agent, process.env, settings.shieldCredentials, settings.passThroughEnv);
  if (shielded.withheld.length) log(`[harness] Withheld ${shielded.withheld.length} unrelated credential variable(s) from this agent: ${shielded.withheld.join(', ')}\n`);
  journal(project.id, { id: run.id, phase: 'intent', action: 'agent_run', role: job.role, task: job.task, ticket: job.ticket?.id, dir, startedFrom: before });

  try {
    // One agent at a time in the signed-in browser; everyone else runs straight away.
    const takeTurn = withBrowser && browser.profile === 'signed_in' ? inTurn : <T,>(work: () => Promise<T>) => work();
    const result = await takeTurn(() => adapter.run({
      cwd: dir,
      mcp,
      askOwner: canAsk ? (input) => askAndWait(run.id, link!.token, input) : undefined,
      mayChange: link ? (request) => mayChange(run.id, link.token, request) : undefined,
      web,
      promptFile,
      task: job.task,
      model: assignment.model,
      timeoutMs: settings.runTimeoutMinutes * 60_000,
      // The owner's own provider keys go to OpenCode only; an account's own variables win over them.
      // GIT_OPTIONAL_LOCKS=0: a coding tool that merely looks at the repository (git status) then takes no lock, so it cannot collide with the harness's own commits.
      env: { GIT_OPTIONAL_LOCKS: '0', ...(assignment.agent === 'opencode' ? providerEnv() : {}), ...profile?.env, ...job.env },
      baseEnv: shielded.env,
      onStart: (pid, command) => {
        Object.assign(run, { pid, command });
        persist(project);
      },
      onOutput: log,
      ctx: { projectName: project.name, idea: project.idea, ticket: job.ticket, answers: (project.ownerAnswers ?? []).map((a) => a.answer), outputFile: job.outputFile, round: job.round, persona: job.persona },
    }));
    flush(); // nothing of the agent's output is still held back when its last lines are judged
    run.usage = result.usage;
    recordRun(assignment, (Date.now() - started) / 1000, result.usage, result.limit);

    // Whatever happened, the agent's changes are checked against the task's path rule.
    if (await uncommitTo(dir, before)) log('\n[harness] The agent committed on its own; the commit was undone so its changes could be checked.\n');
    const reverted = await enforcePathRule(dir, pathRuleFor(job.task, job.ticket, project.protectedTests ?? []));
    // The agent's report is read by the harness and shown to the owner. A stored key that found its way into it is taken out first.
    if (job.outputFile && fs.existsSync(path.join(dir, job.outputFile))) {
      try {
        const raw = fs.readFileSync(path.join(dir, job.outputFile), 'utf8');
        const clean = scrub.text(raw);
        if (clean !== raw) {
          fs.writeFileSync(path.join(dir, job.outputFile), clean);
          log('\n[harness] A stored key was found in the agent\'s report and taken out before anyone was shown it.\n');
        }
      } catch {
        // not readable as text: the step that reads it will say so
      }
    }
    // A run in its own copy hands its result file back to the project workspace, where the engine reads it.
    if (dir !== project.workspace && job.outputFile && fs.existsSync(path.join(dir, job.outputFile))) {
      fs.mkdirSync(path.dirname(path.join(project.workspace, job.outputFile)), { recursive: true });
      fs.copyFileSync(path.join(dir, job.outputFile), path.join(project.workspace, job.outputFile));
    }
    if (reverted.length > 0) {
      run.note = `Reverted changes outside this task's permitted paths: ${reverted.join(', ')}`;
      run.reverted = reverted;
      log(`\n[harness] ${run.note}\n`);
    }

    if (result.limit?.limited || looksLikeLimit(result.exitCode, tail)) {
      const until = result.limit?.resetsAt && result.limit.resetsAt > new Date() ? result.limit.resetsAt : new Date(Date.now() + settings.limitCooldownMinutes * 60_000);
      const scope = scopeOfWindow(result.limit?.window);
      markLimited(assignment, until, scope);
      run.status = 'error';
      run.note = scope
        ? `The ${scope} limit was reached on ${accountKey(assignment)}. That model rests on this account until ${until.toLocaleString()}; other models on it can still be used. Switching to the next choice for this role.`
        : `Usage limit reached on ${accountKey(assignment)}. Resting this account until ${until.toLocaleString()} and switching to the next one.`;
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
    inUse.set(key, Math.max(0, (inUse.get(key) ?? 1) - 1));
    fs.rmSync(path.join(dir, KEYS_FILE), { force: true });
    const shots = shotsOf(project.id, run.id);
    if (shots.length) run.shots = shots;
    const visits = link ? visitsOf(project.id, run.id) : [];
    if (visits.length) run.visits = visits;
    // Its pass is void from here on, and a permission it was given ends with it.
    if (link) closeRun(run.id);
    const diary = readDiary(dir).map((d) => ({ ...d, text: scrub.text(d.text) }));
    if (diary.length) run.diary = diary;
    // Whatever the agent left for the next person is kept where the next person will be handed it.
    const left = TICKET_TASKS.has(job.task) || REPAIR_TASKS.has(job.task) ? scrub.text(readNotes(dir)) : '';
    if (left) {
      const note: HandoffNote = { at: new Date().toISOString(), role: job.role, task: job.task, ticketId: job.ticket?.id, stage: job.ticket ? undefined : project.stage, text: left };
      if (job.ticket) job.ticket.notes = [...(job.ticket.notes ?? []), note].slice(-4);
      else project.repairNotes = [...(project.repairNotes ?? []), note].slice(-8);
    }
    runDirs.delete(run.id);
    run.endedAt = new Date().toISOString();
    journal(project.id, { id: run.id, phase: 'result', action: 'agent_run', status: run.status, note: run.note });
    flush();
    persist(project);
  }
}

/** Run `fn` over `items`, at most `limit` at a time, keeping the order of results. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) {
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i]!, i) };
      } catch (reason) {
        results[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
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
