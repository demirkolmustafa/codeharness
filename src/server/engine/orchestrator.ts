import { blockFacts } from './blockfacts.ts';
import { chooseMutants, isProductCode, mutationRun, type Mutant } from './mutation.ts';
import { fullestWindow } from '../agents/accounts.ts';
import { planShape, breakdown, duration } from '../../shared/views.ts';
import { addGlobalLesson, loadGlobalLessons } from '../core/lessons.ts';
import { sentences } from '../../shared/readable.ts';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { gateRequired, nextStage, type GateKind } from '../../shared/pipeline.ts';
import type { Attempt, Autonomy, ChangeRequest, SideItem, Market, DesignOption, Discipline, Documentation, Escalation, Example, Gate, Idea, IdeaDecision, Project, RefactorCandidate, SecurityFinding, StageId, StandardsReview, TestFinding, Ticket } from '../../shared/types.ts';
import { SIDE_KINDS, IDEA_DECISIONS, AUDIENCES, DISCIPLINES, ELEMENT_TYPES, LAYERS, STUCK_CAUSES } from '../../shared/types.ts';
import { loadPersonas } from './playbook.ts';
import { chainFor, getSettings } from '../agents/registry.ts';
import { isStillRunning, runProcess, stopGroup } from '../agents/process.ts';
import { isValidId, journal, loadProject, screensDir, unfinished, verifyDir, workDir, WORKSPACES_DIR } from '../core/store.ts';
import { captureEval } from './evals.ts';
import { captureScreens, formatFiles, failureLines, describeFailures, failureSignature, loadChecks, parseExampleResults, verifyCommit, type Verified } from './checks.ts';
import { branchWorkspaceFrom, addedBetween, addedByCommits, branchWorkspace, changedBetween, changedFilesFromMain, checkoutClean, clearLocks, discardChanges, diffStatFromMain, checkoutMain, commitAll, hasDiffFromMain, initWorkspace, mergeIntoMain, mergeMainInto, onBeforeCommit, pathsOverlap, removeClean, shaOf, treeOf } from './git.ts';
import { bindProjects, sweep } from './approvals.ts';
import { removeKey, setKey, stripKeys } from '../core/vault.ts';
import { editReal, firstLook, listOutside, LiveReportSchema, liveLines, liveNow, livePlan, liveReport, lookLines, outsideLines, REAL_DOC, recordLive, rememberKey, sideKeysNote, syncRealDoc, visitReal, type LivePlan, type RealEdit } from './real.ts';
import { agentsRunning, vendorOf, ESCALATION_FILE, GUIDE_FILES, mapLimit, persist, runAgent, runAgentForJson, SPEC_FILES, type AgentJob } from './runner.ts';
import { runScanners, scanSecrets } from '../security/scan.ts';

// ---------- output contracts the agents must satisfy ----------

const QuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(20),
        title: z.string().max(120).optional(),
        context: z.string().max(1500).optional(),
        question: z.string().min(1),
        why: z.string().optional(),
        options: z.array(z.string()).max(6).optional(),
        multiple: z.boolean().optional().catch(undefined),
        recommended: z.string().optional(),
      }),
    )
    .max(12),
});

const ExamplesSchema = z.object({
  examples: z
    .array(
      z.object({
        id: z.string().regex(/^E[0-9]{1,3}$/),
        story: z.string().default(''),
        title: z.string().min(1),
        given: z.string().min(1),
        when: z.string().min(1),
        then: z.string().min(1),
      }),
    )
    .min(1)
    .max(80),
  outcomes: z.array(z.object({ id: z.string().max(12).default(''), statement: z.string().min(1).max(300), measure: z.string().max(400).default(''), examples: z.array(z.string().max(8)).max(10).default([]) })).max(5).default([]),
});

const SafePath = z
  .string()
  .min(1)
  .max(200)
  .refine((p) => !p.startsWith('/') && !p.includes('..') && !p.startsWith('.harness') && !p.startsWith('.git'), 'must be a relative path inside the project');

/** Tickets must together cover every approved example: nothing specified may be left unplanned. */
const ticketsSchema = (exampleIds: string[]) =>
  z
    .object({
      tickets: z
        .array(
          z.object({
            id: z.string().regex(/^[A-Za-z0-9-]{1,12}$/),
            title: z.string().min(1),
            description: z.string().default(''),
            acceptance: z.array(z.string()).default([]),
            dependsOn: z.array(z.string()).default([]),
            module: z.string().optional(),
            examples: z.array(z.string()).default([]),
            allowedPaths: z.array(SafePath).min(1).max(30),
            sensitive: z.boolean().default(false),
            hard: z.boolean().default(false),
            discipline: z.enum(DISCIPLINES).default('backend'),
          }),
        )
        .min(1)
        .max(60),
    })
    .superRefine((value, ctx) => {
      const covered = new Set(value.tickets.flatMap((t) => t.examples));
      const missing = exampleIds.filter((id) => !covered.has(id));
      const unknown = [...covered].filter((id) => !exampleIds.includes(id));
      if (missing.length) ctx.addIssue({ code: 'custom', message: `These examples are not covered by any ticket: ${missing.join(', ')}` });
      if (unknown.length) ctx.addIssue({ code: 'custom', message: `These example ids do not exist in the specification: ${unknown.join(', ')}` });
    });

const TestFindingSchema = z.object({
  severity: z.enum(['blocker', 'major', 'minor']),
  title: z.string().min(1).max(300),
  detail: z.string().max(3000).optional(),
  area: z.enum(DISCIPLINES).default('frontend'),
});

/** What a persona tester or the UX tester must hand back. */
const TestReportSchema = z.object({
  applicable: z.boolean().default(true),
  summary: z.string().default(''),
  /** What was actually run, as opposed to only read. */
  exercised: z.string().default(''),
  findings: z.array(TestFindingSchema).max(40).default([]),
});

/** What the technical writer hands back: one entry per kind of reader, each either written or declared not applicable. */
const GuidesSchema = z
  .object({
    guides: z.array(z.object({ audience: z.enum(AUDIENCES), file: z.string(), applicable: z.boolean().default(true), summary: z.string().default('') })).max(6),
  })
  .superRefine((value, ctx) => {
    for (const audience of AUDIENCES) if (!value.guides.some((g) => g.audience === audience)) ctx.addIssue({ code: 'custom', message: `There is no entry for the ${audience} audience. Every audience needs an entry, even if it is "not applicable".` });
    for (const g of value.guides) if (g.applicable && !GUIDE_FILES.includes(g.file)) ctx.addIssue({ code: 'custom', message: `${g.file} is not one of the guide files: ${GUIDE_FILES.join(', ')}` });
  });

const IdeasSchema = z.object({
  ideas: z
    .array(z.object({ id: z.string().regex(/^I[0-9]{1,2}$/), title: z.string().min(1).max(160), description: z.string().min(1).max(1200), benefit: z.string().min(1).max(800), effort: z.enum(['small', 'medium', 'large']) }))
    .max(10)
    .default([]),
});

const EscalationSchema = z.object({
  kind: z.enum(['spec_change', 'new_dependency', 'new_service', 'blocked', 'question', 'test_wrong']),
  questions: z.array(z.object({ question: z.string().min(1).max(600), why: z.string().max(600).optional(), example: z.string().max(300).optional() })).max(6).default([]),
  reason: z.string().min(1).max(4000),
  proposal: z.string().max(4000).default(''),
  // Anything that is not a plain path inside the project is dropped, not trusted.
  paths: z.array(z.string().max(200)).max(20).default([]).transform((list) => list.filter((p) => SafePath.safeParse(p).success)),
});

const ReviewSchema = z.object({
  verdict: z.enum(['approve', 'changes']),
  summary: z.string().default(''),
  findings: z
    .array(z.object({ severity: z.enum(['blocker', 'major', 'minor']), file: z.string().optional(), summary: z.string() }))
    .default([]),
  improvements: z.array(z.string().max(600)).max(10).default([]),
  forOwner: z.object({ adds: z.array(z.string().max(300)).max(5).default([]), checked: z.array(z.string().max(300)).max(5).default([]), toKnow: z.array(z.string().max(300)).max(5).default([]) }).optional(),
});

/** What the architecture review hands back: a short list of behaviour-preserving changes, each sized like a ticket. */
const RefactorsSchema = z.object({
  summary: z.string().default(''),
  candidates: z
    .array(
      z.object({
        id: z.string().regex(/^R[0-9]{1,2}$/),
        title: z.string().min(1).max(200),
        problem: z.string().min(1).max(1500),
        change: z.string().min(1).max(1500),
        benefit: z.string().min(1).max(1500),
        value: z.enum(['high', 'medium', 'low']),
        risk: z.enum(['low', 'medium', 'high']),
        strength: z.enum(['strong', 'worth_exploring', 'speculative']).optional().catch(undefined),
        before: z.array(z.string().max(300)).max(5).optional().catch(undefined),
        after: z.array(z.string().max(300)).max(5).optional().catch(undefined),
        discipline: z.enum(DISCIPLINES).default('backend'),
        allowedPaths: z.array(SafePath).min(1).max(30),
      }),
    )
    .max(8)
    .default([]),
});

/** At most this many refactors are carried out in one project, however many are proposed. */
const MAX_REFACTORS = 4;

const SecuritySchema = z.object({
  verdict: z.enum(['pass', 'fail']),
  summary: z.string().default(''),
  findings: z
    .array(
      z.object({
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        title: z.string(),
        file: z.string().optional(),
        recommendation: z.string().optional(),
      }),
    )
    .default([]),
});

// ---------- project lifecycle ----------

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
}

export async function createProject(input: { name: string; idea: string; autonomy: Autonomy; demo: boolean; skipMarket?: boolean }): Promise<Project> {
  const id = `${slugify(input.name)}-${Date.now().toString(36)}`;
  const project: Project = {
    id,
    name: input.name,
    idea: input.idea,
    skipMarket: input.skipMarket || undefined,
    autonomy: input.autonomy,
    demo: input.demo,
    workspace: path.join(WORKSPACES_DIR, id),
    createdAt: new Date().toISOString(),
    stage: 'discover',
    status: 'idle',
    questions: [],
    clarify: {},
    feedback: {},
    examples: [],
    tickets: [],
    runs: [],
  };
  await initWorkspace(project.workspace);
  persist(project);
  kick(id);
  return project;
}

const active = new Map<string, Promise<void>>();

/** Start the engine for a project unless it is already working on it. */
/**
 * What to do when work stops blocked: explain it to the owner, and perhaps try
 * a way out. Set by the advisor module. It may hand back one more thing to do
 * once the engine has let go of the project, such as trying again.
 */
let afterBlocked: ((id: string) => Promise<(() => void) | undefined>) | undefined;
export const onBlocked = (handler: typeof afterBlocked): void => { afterBlocked = handler; };

export function kick(id: string): void {
  if (active.has(id)) return;
  let then: (() => void) | undefined;
  const done = loop(id)
    .then(async () => { then = loadProject(id)?.status === 'failed' ? await afterBlocked?.(id).catch(() => undefined) : undefined; })
    .finally(() => active.delete(id))
    .then(() => {
      then?.();
      // Something asked for the work to go on while the block was being explained.
      if (loadProject(id)?.status === 'idle') kick(id);
    });
  active.set(id, done);
}

/** Resolves when the engine stops working on the project (used by tests). */
export async function whenSettled(id: string): Promise<void> {
  while (active.has(id)) await active.get(id);
}

// While the engine is working on a project there is exactly one copy of it in
// memory, shared by every agent running for it. Anything that changes the
// project meanwhile (such as the autonomy setting) must change that copy.
const live = new Map<string, Project>();

// Something the owner asked for beside the team's work (looking at the real
// thing, for one) can take many minutes, and writes to the project when it
// ends. While one is going, everything that loads the project gets that same
// copy, and the engine works on it too if it starts meanwhile.
const held = new Map<string, { project: Project; count: number }>();
function hold(id: string): Project {
  const h = held.get(id);
  if (h) {
    h.count++;
    return h.project;
  }
  const project = mustLoad(id);
  held.set(id, { project, count: 1 });
  return project;
}
function release(id: string): void {
  const h = held.get(id);
  if (h && --h.count <= 0) held.delete(id);
}

// An agent's question to the owner is kept on the project, and the owner's keys are taken out of anything about to be saved into a project's history.
bindProjects({ load: (id) => mustLoad(id), save: (project) => persist(project) });
onBeforeCommit(stripKeys);

async function loop(id: string): Promise<void> {
  const project = held.get(id)?.project ?? loadProject(id);
  if (!project) return;
  live.set(id, project);
  try {
    await work(project);
  } finally {
    live.delete(id);
  }
}

async function work(project: Project): Promise<void> {
  for (;;) {
    if (project.status !== 'idle') return;
    project.status = 'running';
    project.error = undefined;
    persist(project);
    try {
      await step(project);
      if (project.status === 'running') project.status = 'idle';
    } catch (err) {
      project.status = 'failed';
      project.error = err instanceof Error ? err.message : String(err);
      // What stopped and where is written down at once, from what the harness itself knows, so the owner is never shown a block without a reason.
      project.blocked = { at: new Date().toISOString(), ...blockFacts(project), status: 'none' };
    }
    persist(project);
  }
}

/**
 * Deal with projects that were mid-step when the harness stopped. Nothing is
 * assumed from the records alone: for everything that was started and not
 * finished, the real state is inspected first.
 *  - An agent that was running may still be running, unsupervised. If it is, it is stopped.
 *  - A merge that was started may or may not have happened. Git is asked.
 * The project is then left for the owner to continue, which resumes from saved work.
 */
export async function recoverInterrupted(projects: Project[]): Promise<void> {
  // Nothing of the harness's own is running yet, so any git lock still lying in a project was left by a process that is gone.
  for (const p of projects) clearLocks(p.workspace);
  for (const p of projects) {
    // Nobody is waiting for the owner's answer any more, and nothing the owner asked for beside the team's work is still going.
    const swept = sweep(p);
    const stale = p.real?.running !== undefined;
    if (p.real && stale) Object.assign(p.real, { running: undefined, failed: 'The harness was restarted while this was running. Start it again when you want it.' });
    if (swept || stale) persist(p);
  }
  for (const p of projects) {
    if (p.status !== 'running') continue;
    const notes: string[] = [];
    for (const r of p.runs) {
      if (r.status !== 'running') continue;
      if (r.pid && r.command && isStillRunning(r.pid, path.basename(r.command))) {
        stopGroup(r.pid);
        notes.push(`The ${r.role} agent was still running without supervision and was stopped.`);
      }
      Object.assign(r, { status: 'error', note: 'Interrupted', endedAt: new Date().toISOString() });
    }
    for (const entry of unfinished(p.id)) {
      if (entry.action !== 'merge') continue;
      const ticket = p.tickets.find((t) => t.id === entry.ticket);
      if (!ticket || ticket.status === 'done') continue;
      const merged = (await runProcess('git', ['merge-base', '--is-ancestor', String(entry.candidate), 'main'], { cwd: p.workspace, timeoutMs: 60_000 }).catch(() => ({ exitCode: 1 }))).exitCode === 0;
      if (merged) {
        ticket.status = 'done';
        notes.push(`Ticket ${ticket.id} had in fact been merged before the interruption; it is marked done.`);
      }
      journal(p.id, { id: entry.id, phase: 'result', action: 'merge', ticket: entry.ticket, recovered: merged ? 'was merged' : 'was not merged' });
    }
    p.status = 'failed';
    p.error = `The harness was stopped while this step was running. ${notes.join(' ')} Press Retry to continue from the last saved point; work that already finished is not repeated.`.replace(/\s+/g, ' ');
    p.blocked = { at: new Date().toISOString(), ...blockFacts(p), status: 'none' };
    persist(p);
  }
}

// ---------- gates ----------

function finishStage(project: Project, stage: Exclude<StageId, 'build' | 'done'>, gate: { title: string; summary: string; artifacts: string[] }): void {
  delete project.feedback[stage];
  if (gateRequired(project.autonomy, stage as GateKind)) {
    project.gate = { stage, ...gate };
    project.status = 'awaiting_approval';
  } else {
    advance(project);
  }
}

function advance(project: Project): void {
  if (project.stage === 'ideas') project.spec = { version: 1, hash: specHash(project.workspace) }; // the specification is approved: the contract is now frozen
  project.gate = undefined;
  project.stage = nextStage(project.stage);
  project.status = 'idle';
}

/** Fingerprint of the approved specification files. */
function specHash(ws: string): string {
  const hash = createHash('sha256');
  for (const rel of ['docs/spec.md', 'docs/examples.json']) hash.update(fs.existsSync(path.join(ws, rel)) ? fs.readFileSync(path.join(ws, rel)) : '');
  return hash.digest('hex');
}

function assertSpecIntact(project: Project): void {
  if (project.spec && specHash(project.workspace) !== project.spec.hash) {
    throw new Error('The approved specification files were changed outside the approval process. Restore docs/spec.md and docs/examples.json from git, then retry.');
  }
}

const ExplanationSchema = z.object({
  explanation: z.string().min(1).max(4000),
  terms: z.array(z.object({ term: z.string().min(1).max(80), meaning: z.string().min(1).max(400) })).max(8).default([]),
});
/** Have the QA engineer write a ticket's acceptance tests again. Developers never edit those tests themselves. */
export function requestTestRewrite(ticket: Ticket, problem: string): void {
  ticket.acceptanceWritten = false;
  ticket.testProblem = problem.trim().slice(0, 6000);
}

/** Record something the team learned on this project. The same lesson is kept once. */
export function addLesson(project: Project, text: string, source: string): void {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (clean.length < 12) return;
  const same = (a: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const lessons = (project.lessons ??= []);
  if (lessons.some((l) => same(l.text) === same(clean))) return;
  lessons.push({ id: `L${lessons.length + 1}-${Date.now().toString(36)}`, text: clean, source, at: new Date().toISOString() });
  project.lessons = lessons.slice(-30);
}

/** The owner removes a lesson, or chooses to carry it into every project. */
export function editLesson(id: string, lessonId: string, action: 'remove' | 'promote'): Project {
  notWhileAdvising(id);
  const project = mustLoad(id);
  const lesson = project.lessons?.find((l) => l.id === lessonId);
  if (!lesson) throw new Error('That lesson is no longer there.');
  if (action === 'promote') addGlobalLesson(lesson.text, project.name);
  else project.lessons = project.lessons!.filter((l) => l.id !== lessonId);
  persist(project);
  return project;
}

const explaining = new Set<string>();

// While the advisor is reading a project that the team is not working on, the
// owner's own actions wait: the advisor holds a copy of the project's state and
// would otherwise write over the decision when it finishes.
const advising = new Set<string>();
export function setAdvising(id: string, on: boolean): void {
  if (on) advising.add(id);
  else advising.delete(id);
}
export const isAdvising = (id: string) => advising.has(id);
const notWhileAdvising = (id: string) => {
  if (advising.has(id) && !live.has(id)) throw new Error('The advisor is still writing its answer. Wait for it, then decide.');
};
export const isLive = (id: string) => live.has(id);

/**
 * The owner did not understand what they are being asked: have an agent say it
 * again in simpler words. Nothing about the decision changes; the simpler text
 * is shown next to the original.
 */
export async function explainGate(id: string): Promise<Project> {
  notWhileAdvising(id);
  const project = mustLoad(id);
  const gate = project.gate;
  if (project.status !== 'awaiting_approval' || !gate) throw new Error('This project is not waiting for an approval.');
  if (live.has(id)) throw new Error('The team is still working on other tickets. Try again in a moment.');
  if (explaining.has(id)) throw new Error('An explanation is already being written.');
  explaining.add(id);
  try {
    const ticket = gate.ticketId ? project.tickets.find((t) => t.id === gate.ticketId) : undefined;
    const esc = gate.escalation;
    const text = [
      gate.summary,
      gate.reasons?.length ? `Why the team stopped here: ${gate.reasons.join(' ')}` : '',
      esc?.questions?.length ? `The answer boxes they see:\n${esc.questions.map((q) => `- ${q.question}${q.why ? ` (why it matters: ${q.why})` : ''}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
    const context = [
      gate.artifacts.length ? `Files they were shown with it: ${gate.artifacts.map((a) => `\`${a}\``).join(', ')}` : '',
      ticket ? `It is about ticket ${ticket.id}, "${ticket.title}", whose technical description is:\n\n${ticket.description}` : '',
    ].filter(Boolean).join('\n\n');
    const out = await runAgentForJson(project, { role: 'analyst', task: 'explain', outputFile: '.harness/tmp/explanation.json', vars: { gateTitle: gate.title, gateText: text, gateContext: context } }, ExplanationSchema);
    if (project.gate !== gate) throw new Error('The question changed while the explanation was being written.');
    gate.simple = out;
    persist(project);
    return project;
  } finally {
    explaining.delete(id);
  }
}

export async function decideGate(id: string, decision: 'approve' | 'changes', feedback: string, selected?: string[], choices?: Record<string, IdeaDecision>, more?: { features?: string[]; better?: string[] }): Promise<Project> {
  notWhileAdvising(id);
  const project = mustLoad(id);
  const gate = project.gate;
  if (project.status !== 'awaiting_approval' || !gate) throw new Error('This project is not waiting for an approval.');
  if (explaining.has(id)) throw new Error('An explanation is still being written. Wait for it, then decide.');
  const ticket = gate.ticketId ? project.tickets.find((t) => t.id === gate.ticketId) : undefined;
  const waited = project.waits?.at(-1);
  if (waited && !waited.to) waited.outcome = decision === 'approve' ? 'approved' : 'changes';
  project.gate = undefined;
  if (gate.stage === 'ideas' && project.ideas && !project.ideas.decided) {
    // Sorting the ideas: every one gets a decision. Anything the owner did not touch is kept for later, never built by default.
    for (const idea of project.ideas.items) idea.decision = choices?.[idea.id] ?? 'later';
    project.ideas.decided = true;
    project.status = 'idle';
  } else if (gate.stage === 'improve' && !ticket && project.refactoring && !project.refactoring.decided) {
    // The owner chooses which improvements are worth doing. Choosing none is a valid answer.
    if (decision === 'approve') {
      chooseRefactors(project, selected ?? project.refactoring.candidates.filter((c) => c.value === 'high' && c.risk !== 'high').map((c) => c.id));
    } else {
      if (!feedback.trim()) throw new Error('Please say what the review should look at instead.');
      project.feedback.improve = feedback;
      project.refactoring = undefined;
    }
    project.status = 'idle';
  } else if (gate.escalation && ticket) {
    const esc = gate.escalation;
    const answer = feedback.trim();
    if (decision === 'approve' && (esc.kind === 'question' || esc.questions?.length) && !answer) throw new Error('Please fill in an answer first. If you do not know, choose "I cannot answer this" and say so.');
    // Whatever the owner says is kept for every later developer, not only the one who asked.
    if (answer) (project.ownerAnswers ??= []).push({ ticketId: ticket.id, asked: esc.reason, answer });
    if (decision === 'approve') {
      if (esc.kind === 'test_wrong') requestTestRewrite(ticket, `${esc.reason}${esc.proposal ? `\n\n${esc.proposal}` : ''}${answer ? `\n\nThe product owner adds: ${answer}` : ''}`);
      if (esc.kind === 'spec_change') project.pendingAmendment = { ticketId: ticket.id, proposal: `${esc.reason}\n\n${esc.proposal}` };
      // Approving a request for more files has to actually grant them, or the developer's next attempt is undone again.
      const granted = (esc.paths ?? []).filter((p) => !ticket.allowedPaths.includes(p) && !SPEC_FILES.includes(p) && !(project.protectedTests ?? []).includes(p));
      ticket.allowedPaths.push(...granted);
      if (esc.kind === 'test_wrong') ticket.feedback = 'You reported that an acceptance test was wrong. The product owner agreed, and the QA engineer has written this ticket\'s tests again. Read them before you continue, and make them pass.';
      else if (esc.kind === 'question') ticket.feedback = `You asked the product owner: "${esc.reason}". Their answer, in their own words:\n${answer}\n\nUse exactly what they gave you. Do not ask for it again.`;
      else ticket.feedback = `You raised this with the product owner: "${esc.reason}". They APPROVED it${esc.kind === 'spec_change' ? ' and the specification and acceptance tests have been updated; read them again' : ''}. Proposal that was approved: ${esc.proposal}${answer ? `\n\nThe product owner's answer, in their own words:\n${answer}` : ''}${granted.length ? `\n\nYou may now also change: ${granted.join(', ')}.` : ''}`;
    } else {
      if (!feedback.trim()) throw new Error('Please say why, so the team knows how to proceed.');
      ticket.feedback = `You raised this with the product owner: "${esc.reason}". ${esc.kind === 'question' ? 'They could not answer' : 'They DECLINED it'}. Their answer: ${feedback}\n\nComplete the ticket within the existing specification and dependencies.`;
    }
    ticket.status = 'todo';
    project.status = 'idle';
  } else if (gate.market && project.market) {
    if (decision === 'approve') {
      // Every feature gets a decision. What the owner did not touch keeps the researcher's suggestion, which they saw.
      for (const f of project.market.features) f.decision = choices?.[f.id] ?? f.suggested;
      // The owner's own features join the list, to be built now: they typed them in because they want them.
      const mine = [...new Set((more?.features ?? []).map((n) => n.replace(/\s+/g, ' ').trim()).filter((n) => n.length > 1))].slice(0, 20);
      project.market.features.push(...mine.map((name, i) => ({ id: `M${i + 1}`, name, what: 'Added by the product owner; no product in the research has it.', prevalence: 'own' as const, products: [], suggested: 'now' as const, decision: 'now' as const })));
      // Weaknesses of other products that the owner wants theirs to do better. Ids are W<product>.<weakness>, counted from 1.
      project.market.better = (more?.better ?? []).flatMap((wid) => {
        const [p, w] = wid.slice(1).split('.').map(Number);
        const product = project.market!.products[(p ?? 0) - 1];
        const text = product?.weaknesses[(w ?? 0) - 1];
        return product && text ? [{ product: product.name, text }] : [];
      });
      project.market.decided = true;
      writeMarketDoc(project);
      await commitAll(project.workspace, 'docs: the market, and how its features were sorted');
    } else {
      if (!feedback.trim()) throw new Error('Please say what the research missed or got wrong.');
      project.marketNote = feedback;
      project.market = undefined;
    }
    project.status = 'idle';
  } else if (gate.vision && project.vision) {
    if (decision === 'approve') {
      // The owner's wording stands. If they edited the text, theirs replaces the analyst's.
      Object.assign(project.vision, { text: feedback.trim() || project.vision.draft, confirmed: true, note: undefined });
    } else {
      if (!feedback.trim()) throw new Error('Please say what was misunderstood, or correct the text and confirm it.');
      project.vision = { draft: '', confirmed: false, note: feedback };
    }
    project.status = 'idle';
  } else if (gate.change) {
    const asked = project.requests?.find((r) => r.id === gate.change);
    if (decision !== 'approve') {
      if (!feedback.trim()) throw new Error('Please say what should be different.');
      if (asked) Object.assign(asked, { feedback, phase: 'specify' });
    }
    project.status = 'idle';
  } else if (decision === 'approve') {
    if (ticket) {
      await mergeTicket(project, ticket);
      project.status = 'idle';
    } else {
      advance(project);
    }
  } else {
    if (!feedback.trim()) throw new Error('Please say what should change.');
    if (ticket) {
      ticket.feedback = feedback;
      ticket.status = 'todo';
    } else {
      project.feedback[gate.stage] = feedback;
    }
    project.status = 'idle';
  }
  presentQueuedGate(project);
  persist(project);
  kick(id);
  return project;
}

/** If approvals are waiting in line, put the next one in front of the owner. Returns true if it did. */
function presentQueuedGate(project: Project): boolean {
  if (project.gate || !project.pendingGates?.length) return false;
  project.gate = project.pendingGates.shift();
  project.status = 'awaiting_approval';
  return true;
}

export function submitAnswers(id: string, answers: Record<string, string>, finish = false): Project {
  notWhileAdvising(id);
  const project = mustLoad(id);
  if (project.status !== 'awaiting_answers') throw new Error('This project is not waiting for answers.');
  for (const q of project.questions) if (q.answer === undefined) q.answer = (answers[q.id] ?? '').trim() || '(no answer given; decide sensibly and state the assumption)';
  // The product owner may end the interview; the agent then states what it assumed instead of asking.
  if (finish && project.stage !== 'build' && !activeRequest(project)) {
    const stage: Stage = project.stage === 'spec' ? 'spec' : project.stage === 'ideas' ? 'ideas' : 'discover';
    project.clarify[DONE[stage]] = true;
    project.clarify[STOPPED[stage]] = true;
  }
  project.status = 'idle';
  persist(project);
  kick(id);
  return project;
}

/** `note`: what the owner wants the team to know before it tries again. It goes to the developer of every ticket that was stuck. */
export function retry(id: string, note = '', rewriteTests = false, byTeam = false): Project {
  notWhileAdvising(id);
  const project = mustLoad(id);
  if (project.status !== 'failed') throw new Error('Only a failed project can be retried.');
  for (const t of project.tickets) {
    if (t.status === 'blocked' && rewriteTests && t.examples.length > 0) {
      // The owner judges that the test, not the product, is at fault: the QA engineer writes it again.
      const said = (t.checks ?? []).filter((c) => !c.ok).flatMap((c) => failureLines(c.output));
      requestTestRewrite(t, `${note.trim() || 'The product owner asked for these tests to be looked at again, because the developer could not make them pass.'}${said.length ? `\n\nWhen the developer was stuck, the failing check said:\n${said.map((l) => `- ${l}`).join('\n')}` : ''}`);
      t.feedback = 'The acceptance tests of this ticket were looked at again by the QA engineer. Read them before you continue, and make them pass.';
    } else if (t.status === 'blocked' && note.trim()) {
      const said = (t.checks ?? []).filter((c) => !c.ok).flatMap((c) => failureLines(c.output));
      t.feedback = `Your earlier attempts at this ticket got stuck. The product owner looked at it and says:\n\n${note.trim()}${said.length ? `\n\nWhen you were stuck, the failing check said:\n${said.map((l) => `- ${l}`).join('\n')}\n\nRun the checks yourself to see the full output.` : ''}`;
    }
    if (t.status === 'blocked') t.lastFailure = undefined;
    if (t.status === 'blocked' && t.attemptLog?.length) t.attemptLog.at(-1)!.tree = ''; // the owner asked again, so an unchanged attempt is not held against the next one // the owner asked for another go: a fresh set of attempts
    if (t.status === 'blocked' || t.status === 'in_progress') t.status = 'todo';
  }
  // The owner stepping in settles the block; the team trying by itself is remembered, so it does not try the same way twice.
  if (byTeam) {
    const waited = project.waits?.at(-1);
    if (waited && !waited.to && waited.kind === 'failed') waited.self = true;
  } else {
    project.autoTried = undefined;
  }
  project.blocked = undefined;
  // With no ticket stuck, what the owner wrote is for whoever repairs the checks of the stage that stopped.
  if (note.trim() && !project.tickets.some((t) => t.feedback?.includes(note.trim()))) project.repairNote = note.trim();
  project.status = 'idle';
  project.error = undefined;
  persist(project);
  kick(id);
  return project;
}

export function setAutonomy(id: string, autonomy: Autonomy): Project {
  notWhileAdvising(id);
  const project = mustLoad(id);
  project.autonomy = autonomy;
  persist(project);
  return project;
}

export function mustLoad(id: string): Project {
  const project = isValidId(id) ? (live.get(id) ?? held.get(id)?.project ?? loadProject(id)) : undefined;
  if (!project) throw new Error('Project not found.');
  return project;
}

// ---------- stages ----------

const feedbackBlock = (text?: string) =>
  text ? `A previous version of this document exists. The product owner asked for these changes:\n\n> ${text.replace(/\n/g, '\n> ')}\n\nRevise the existing files accordingly.` : '';

async function step(project: Project): Promise<void> {
  const ws = project.workspace;
  assertSpecIntact(project);
  const request = activeRequest(project);
  if (request?.phase && project.stage === 'plan') return requestStep(project, request);
  switch (project.stage) {
    case 'discover': {
      await checkoutMain(ws);
      if (!project.clarify.discoverDone && !project.feedback.discover) {
        // Once the owner has said what they want, look at what exists; every later question can then draw on it.
        if (await marketStep(project)) return;
        // With research ahead, the very first questions are only about who else does this and who it is for; the detail comes after.
        const first = !project.questions.some((q) => q.stage === 'discover') && getSettings().marketResearch !== false && !project.skipMarket;
        const focus = first
          ? '## This first round is only about competitors and users\n\nBefore anything else, similar products will be researched. Ask two or three questions, and only these: which similar products or projects the owner already knows (free text; say that "none" is a fine answer); who exactly the product is for; and what they dislike about the products that exist. Leave every other question for later rounds, which will be able to draw on the research.'
          : '';
        if (await askNextRound(project, 'discover', 'questions', { market: marketBlock(project), focus })) return;
      }
      if (!project.feedback.discover && (await visionStep(project))) return;
      clearOpenItems(ws);
      await runAgent(project, { role: 'analyst', task: 'brief', vars: { vision: project.vision?.confirmed ? `## What the product owner confirmed\n\nThe owner read this statement of what they want and confirmed it, in these words. The brief must agree with it; where it and anything else conflict, it wins:\n\n> ${(project.vision.text ?? '').replace(/\n/g, '\n> ')}` : '', market: marketBlock(project), answers: answersText(project, 'discover'), feedback: feedbackBlock(project.feedback.discover), openPolicy: openPolicy(project, 'discover') } });
      requireFile(ws, 'docs/brief.md', 'analyst');
      // Anything the analyst had to assume while writing goes back to the owner as another round.
      if (reopenForAssumptions(project, 'discover', ['docs/brief.md'])) {
        await commitAll(ws, 'docs: draft product brief'); // keep the draft so the next round builds on it
        return;
      }
      await commitAll(ws, 'docs: product brief');
      finishStage(project, 'discover', { title: 'Product brief', summary: gateText(
        ['What this is', ['The analyst turned your idea and your answers into a one-page brief.', 'Everything that follows is built from it.']],
        ['What to check', ['Does it describe the product you have in mind?', 'Is anything important missing, or there that you do not want?']],
        ['Worth knowing', [remainingNote(project, 'discover', ['docs/brief.md'])]],
        ['What your approval does', ['The team goes on to write the specification: concrete examples of correct behaviour.', 'To correct the brief, choose "Request changes" and say what in your own words.']],
      ), artifacts: existing(ws, ['docs/brief.md', 'docs/glossary.md', 'docs/market.md']) });
      return;
    }
    case 'spec': {
      await checkoutMain(ws);
      if (!project.feedback.spec) {
        if (!project.clarify.specDraftsDone) {
          // Three viewpoints, written separately, so one agent's blind spots are not the specification's.
          await runAgent(project, { role: 'analyst', task: 'spec_business', outputFile: '.harness/tmp/spec-business.md' });
          requireFile(ws, '.harness/tmp/spec-business.md', 'analyst');
          // The two challenges do not depend on each other, so they can run side by side, each in its own copy.
          const challenges: AgentJob[] = [
            { role: 'tester', task: 'spec_risk', outputFile: '.harness/tmp/spec-risk.md' },
            { role: 'architect', task: 'spec_feasibility', outputFile: '.harness/tmp/spec-feasibility.md' },
          ];
          const done = await mapLimit(challenges, getSettings().parallelAgents, (job) => runIsolated(project, job, job.task, ['spec-business.md']));
          rethrowFirst(done);
          project.clarify.specDraftsDone = true;
          persist(project);
        }
        // Where the viewpoints disagree or the text can be read two ways, the choice is the owner's, not the analyst's.
        if (!project.clarify.specDone && (await askNextRound(project, 'spec', 'spec_questions'))) return;
      }
      clearOpenItems(ws);
      const out = await runAgentForJson(project, { role: 'analyst', task: 'spec', outputFile: 'docs/examples.json', vars: { feedback: feedbackBlock(project.feedback.spec), answers: answersText(project, 'spec') || '(none were needed)', openPolicy: openPolicy(project, 'spec') } }, ExamplesSchema);
      requireFile(ws, 'docs/spec.md', 'analyst');
      if (reopenForAssumptions(project, 'spec', ['docs/spec.md'])) {
        await commitAll(ws, 'docs: draft specification');
        return;
      }
      project.examples = out.examples;
  if (out.outcomes.length > 0 || !project.outcomes) project.outcomes = out.outcomes.map((x, i) => ({ ...x, id: `O${i + 1}`, examples: x.examples.filter((e) => out.examples.some((k) => k.id === e)) }));
      writeExamplesDoc(ws, project.examples, 1);
      await commitAll(ws, 'docs: specification and key examples');
      // No approval yet: the owner first sees further ideas, and approves the final specification once, after that.
      advance(project);
      return;
    }
    case 'ideas':
      return ideasStage(project);
    case 'architecture': {
      await checkoutMain(ws);
      // How people will use it comes before how it is built, so the design can shape the architecture.
      await runAgent(project, { role: 'ux_designer', task: 'ux_design', vars: { feedback: feedbackBlock(project.feedback.architecture) } });
      requireFile(ws, 'docs/ux.md', 'UX designer');
      await groundwork(project);
      const choiceFile = path.join(ws, '.harness/tmp/design-choice.json');
      fs.rmSync(choiceFile, { force: true });
      await runAgent(project, { role: 'architect', task: 'architecture', vars: { feedback: feedbackBlock(project.feedback.architecture), designs: designsBlock(project) } });
      requireFile(ws, 'docs/architecture.md', 'architect');
      if (project.designs) {
        try {
          const choice = DesignChoiceSchema.parse(JSON.parse(fs.readFileSync(choiceFile, 'utf8')));
          Object.assign(project.designs, { chosen: choice.chosen <= project.designs.options.length ? choice.chosen : undefined, why: choice.why || undefined });
        } catch {
          Object.assign(project.designs, { chosen: undefined, why: undefined }); // the designs were still in front of the architect
        }
      }
      loadChecks(ws); // fails with a clear message if missing or invalid
      await commitAll(ws, 'docs: architecture and decisions');
      // Before anything is built: how could this be attacked, and what must stop it? Each protection becomes work for a ticket.
      try {
        const model = await runAgentForJson(project, { role: 'security', task: 'threat_model', outputFile: '.harness/tmp/threats.json', vars: {} }, ThreatsSchema);
        project.threats = { assets: model.assets, threats: model.threats.map((t, i) => ({ ...t, id: `TH${i + 1}` })), at: new Date().toISOString() };
        await commitAll(ws, 'docs: threat model');
      } catch {
        project.threats = undefined; // the security audit later still looks at the finished product
      }
      // What the product depends on outside this computer, and the keys it needs: asked for now, looked at before the work is planned.
      await listOutside(project);
      await drawVisuals(project);
      finishStage(project, 'architecture', { title: 'Architecture', summary: gateText(
        ['What this is', ['The UX designer described how people will use the product.', 'The architect chose the technology and split the product into parts.', 'Each big decision is written down with what was gained and what was given up.']],
        ['What to check', ['Look at the pictures first: the sketches of the screens and the map of the system are under the Product and Architecture tabs.', 'Do the screens and steps match how you picture the product?', 'In the decision records, look for anything that costs money, ties you to a company, or limits what the product can do later.', 'You do not need to judge the technology itself.']],
        ['Facts that were looked up', project.research?.findings.length ? [project.research.checked ? 'Before choosing, an agent read the current official documentation. The full list, with the address of each page, is in `docs/research.md`.' : '**These facts were not checked against current sources**, because the agent had no internet access. Treat them as its best memory.', ...project.research.findings.slice(0, 3).map((f) => `**${f.question}** ${f.answer}`)] : []],
        ['The core of the product was designed ' + (project.designs ? `${project.designs.options.length} ways` : 'once'), project.designs ? [...project.designs.options.map((o, i) => `**${i + 1}. ${o.direction}${project.designs!.chosen === i + 1 ? ' (chosen)' : ''}.** ${o.forOwner}`), project.designs.chosen === 0 ? `The architect combined them. ${project.designs.why ?? ''}` : project.designs.chosen ? `Why the architect chose number ${project.designs.chosen}: ${project.designs.why ?? 'no reason was recorded.'}` : 'The architect had all of them in front of it but did not record which it followed.', 'The designs are side by side under the Architecture tab.'] : []],
        ['How it could be attacked', project.threats?.threats.length ? [`The security auditor found ${plural(project.threats.threats.length, 'way')} this product could be attacked or misused, before anything is built: ${(['critical', 'high', 'medium', 'low'] as const).map((sev) => [sev, project.threats!.threats.filter((t) => t.severity === sev).length] as const).filter(([, n]) => n > 0).map(([sev, n]) => `${n} ${sev}`).join(', ')}.`, ...project.threats.threats.slice(0, 3).map((t) => `**${t.title}.** What stops it: ${t.protection}`), 'Each protection becomes part of a ticket, and the security audit checks every one at the end.'] : []],
        ['What it needs outside this computer', outsideLines(project)],
        ['What your approval does', ['The work is cut into small tickets, following this design.', 'Changing the design later is possible but costs rework.']],
      ), artifacts: [...existing(ws, ['docs/ux.md', 'docs/research.md', 'docs/architecture.md', 'docs/coding-standards.md', 'docs/threat-model.md']), ...listDocs(ws, 'docs/adr'), '.harness/checks.json'] });
      return;
    }
    case 'plan': {
      await checkoutMain(ws);
      // Before anything is planned: go and look at the real sites and services, so the plan and the tests are made against what is really there.
      await firstLook(project);
      const out = await runAgentForJson(project, { role: 'planner', task: 'plan', outputFile: '.harness/tmp/tickets.json', vars: { feedback: feedbackBlock(project.feedback.plan), examples: examplesText(project.examples), agents: String(getSettings().parallelAgents) } }, ticketsSchema(project.examples.map((e) => e.id)));
      const ids = new Set(out.tickets.map((t) => t.id));
      project.tickets = out.tickets.map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => ids.has(d) && d !== t.id), sensitive: t.sensitive || looksSensitive(t), status: 'todo', attempts: 0 }));
      const list = project.tickets.map((t) => `- **${t.id}** ${t.title} — examples ${t.examples.join(', ') || 'none'}${t.dependsOn.length ? `, after ${t.dependsOn.join(', ')}` : ''}${t.sensitive ? ' — **sensitive**' : ''} — ${t.discipline}`).join('\n');
      // Before the owner approves the plan: assume it went badly, and say why, while each cause is still cheap to remove.
      try {
        const tickets = project.tickets.map((t) => `- **${t.id} ${t.title}** (${t.discipline}${t.dependsOn.length ? `, after ${t.dependsOn.join(', ')}` : ''}; examples ${t.examples.join(', ') || 'none'}; may change ${t.allowedPaths.join(', ')}): ${t.description.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n');
        const pm = await runAgentForJson(project, { role: 'advisor', task: 'premortem', outputFile: '.harness/tmp/premortem.json', vars: { tickets } }, PremortemSchema);
        project.premortem = { risks: pm.risks, at: new Date().toISOString() };
      } catch {
        project.premortem = undefined;
      }
      finishStage(project, 'plan', { title: 'Ticket plan', summary: `${gateText(
        ['What this is', [`The work was cut into ${plural(project.tickets.length, 'ticket')}. Each one delivers a small working piece.`, 'Every approved example is assigned to a ticket.', project.tickets.some((t) => t.sensitive) && `${plural(project.tickets.filter((t) => t.sensitive).length, 'ticket')} marked sensitive (login, permissions, payments or personal data). Each of those will stop for your approval.`]],
        ['How much can be built at the same time', (() => {
          const shape = planShape(project.tickets);
          const agents = getSettings().parallelAgents;
          return [
            `At most ${shape.widest} ticket(s) can be built side by side. The harness is set to ${agents} agent(s) at a time${agents < shape.widest ? ', so raising that number under Agents & settings would make this plan faster' : agents > shape.widest ? ', which is more than this plan can use' : ''}.`,
            `The longest chain of tickets that must follow one another is ${shape.longestChain.length} long (${shape.longestChain.join(' → ')}). That chain sets the shortest possible time, however many agents work.`,
            'While a finished ticket waits for your approval, the tickets that depend on it are started as drafts, so your approval time is not lost.',
          ];
        })()],
        ['What could go wrong', project.premortem?.risks.length ? [...project.premortem.risks.slice(0, 4).map((x) => `**${x.title}** (${x.likelihood}${x.where ? `, ${x.where}` : ''}). ${x.why} What to do now: ${x.fix}`), 'Your advisor imagined this project had gone badly and worked out why. To have the plan redone with any of these dealt with, choose "Request changes" and say which.'] : []],
        ['What the real sites and services are like', lookLines(project)],
        ['What to check', ['Does the order make sense: does something you can try arrive early?', 'Is anything you expected missing from the list?']],
        ['What your approval does', ['The team starts building, ticket by ticket.']],
      )}\n\n### The tickets\n\n${list}`, artifacts: existing(ws, [REAL_DOC]) });
      return;
    }
    case 'build':
      return buildStage(project);
    case 'improve':
      return improveStage(project);
    case 'verify':
      return verifyStage(project);
    case 'security':
      return securityStage(project);
    case 'document':
      return documentStage(project);
    case 'done':
      await checkoutMain(ws);
      writeDeliveryRecord(project);
      await commitAll(ws, 'docs: delivery record');
      await retrospective(project);
      project.status = 'done';
      // A finished request becomes a version of the product, and the next one in the list starts.
      if (request) Object.assign(request, { status: 'done', phase: undefined, before: undefined, finishedAt: new Date().toISOString(), version: (project.version ?? 1) + 1 });
      if (request) project.version = request.version;
      startNextRequest(project);
      return;
  }
}

const SENSITIVE_RE = /\b(auth\w*|login|log-?in|sign-?in|password|credential|permission|role-based|access control|session|token|payment|billing|checkout|invoice|card|personal data|pii|gdpr|email address|phone number)\b/i;
const looksSensitive = (t: { title: string; description: string; allowedPaths: string[] }) => SENSITIVE_RE.test(`${t.title} ${t.description} ${t.allowedPaths.join(' ')}`);

const MANIFESTS = new Set(['package.json', 'requirements.txt', 'pyproject.toml', 'Pipfile', 'go.mod', 'Cargo.toml', 'Gemfile', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Podfile', 'pubspec.yaml', 'composer.json', 'Package.swift']);

const examplesText = (examples: Example[]) => examples.map((e) => `- **${e.id}** ${e.title}\n  - Given ${e.given}\n  - When ${e.when}\n  - Then ${e.then}`).join('\n');

/** The readable form of the examples is generated, so it can never drift from the JSON the tests are traced to. */
function writeExamplesDoc(ws: string, examples: Example[], version: number): void {
  const rows = examples.map((e) => `| ${e.id} | ${cell(e.title)} | ${cell(e.given)} | ${cell(e.when)} | ${cell(e.then)} |`).join('\n');
  fs.writeFileSync(path.join(ws, 'docs/spec-examples.md'), `# Key examples (specification version ${version})\n\nEach row is one concrete case the finished product must handle exactly as written. Acceptance tests are written from these rows.\n\n| Id | Example | Given | When | Then |\n|---|---|---|---|---|\n${rows}\n`);
}
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Apply a specification change the product owner approved, then bring the affected ticket up to date. */
async function amendSpec(project: Project): Promise<void> {
  const ws = project.workspace;
  const { ticketId, proposal } = project.pendingAmendment!;
  await checkoutMain(ws);
  const out = await runAgentForJson(project, { role: 'analyst', task: 'spec_amend', outputFile: 'docs/examples.json', vars: { proposal, current: JSON.stringify({ examples: project.examples, outcomes: (project.outcomes ?? []).map(({ statement, measure, examples }) => ({ statement, measure, examples })) }, null, 2) } }, ExamplesSchema);
  const version = (project.spec?.version ?? 1) + 1;
  project.examples = out.examples;
  if (out.outcomes.length > 0 || !project.outcomes) project.outcomes = out.outcomes.map((x, i) => ({ ...x, id: `O${i + 1}`, examples: x.examples.filter((e) => out.examples.some((k) => k.id === e)) }));
  writeExamplesDoc(ws, project.examples, version);
  await commitAll(ws, `docs: specification version ${version}`);
  project.spec = { version, hash: specHash(ws) };
  project.pendingAmendment = undefined;
  const ticket = project.tickets.find((t) => t.id === ticketId);
  if (ticket) {
    const known = new Set(project.examples.map((e) => e.id));
    ticket.examples = ticket.examples.filter((id) => known.has(id));
    ticket.acceptanceWritten = false; // the tests must be rewritten against the new version
    await branchWorkspace(ws, branchOf(ticket), ticketDir(project, ticket));
    await mergeMainInto(ticketDir(project, ticket));
  }
  persist(project);
}

function readEscalation(ws: string): Escalation | undefined {
  const file = path.join(ws, ESCALATION_FILE);
  if (!fs.existsSync(file)) return undefined;
  try {
    const parsed = EscalationSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : { kind: 'blocked', reason: 'The agent asked for a decision but its request could not be read.', proposal: fs.readFileSync(file, 'utf8').slice(0, 2000) };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

const ESCALATION_TITLE: Record<Escalation['kind'], string> = {
  spec_change: 'wants to change the specification',
  new_dependency: 'wants to add a dependency',
  new_service: 'wants to use an external service',
  blocked: 'needs a decision',
  question: 'needs information from you',
  test_wrong: 'says an acceptance test is wrong',
};

const ESCALATION_EFFECT: Record<Escalation['kind'], string> = {
  spec_change: 'The specification and its tests are updated as proposed, then the ticket continues.',
  new_dependency: 'The developer may add the package. The ticket will still stop for you if a dependency file changes.',
  new_service: 'The developer may use the service. Check first what it costs and what data is sent to it.',
  blocked: 'The developer proceeds as proposed.',
  question: 'Your answer is passed to the developer.',
  test_wrong: 'The QA engineer, not the developer, writes this ticket\'s tests again with the developer\'s findings in hand. The specification stays exactly as it is.',
};

// ---------- assumptions are questions that have not been asked yet ----------

const OPEN_FILE = '.harness/tmp/open.json';
type Stage = 'discover' | 'spec' | 'ideas';

const ThreatsSchema = z.object({ assets: z.array(z.string().max(200)).max(12).default([]), threats: z.array(z.object({ id: z.string().max(12).default(''), title: z.string().min(1).max(200), who: z.string().max(300).optional(), how: z.string().max(500).optional(), harm: z.string().max(500).optional(), severity: z.enum(['critical', 'high', 'medium', 'low']).catch('medium'), protection: z.string().max(600).default('') })).max(14).default([]) });
const StandardsSchema = z.object({ summary: z.string().max(1200).default(''), findings: z.array(z.object({ kind: z.enum(['standard', 'smell']).catch('smell'), severity: z.enum(['major', 'minor']).catch('minor'), file: z.string().max(300).optional(), rule: z.string().max(300).optional(), summary: z.string().min(1).max(800) })).max(30).default([]) });
const ResearchSchema = z.object({ checked: z.boolean().default(false), findings: z.array(z.object({ question: z.string().min(1).max(400), answer: z.string().max(800).default(''), source: z.string().max(500).optional() })).max(8).default([]) });
const text = (max: number) => z.string().max(max).default('');
const DesignSchema = z.object({ module: z.string().min(1).max(120), purpose: text(500), interface: text(4000), usage: text(3000), hides: text(1500), dependencies: text(1500), strengths: z.array(z.string().max(400)).max(3).default([]), costs: z.array(z.string().max(400)).max(3).default([]), forOwner: text(600) });
const DesignChoiceSchema = z.object({ chosen: z.number().int().min(0).max(3), why: text(800) });
/** The directions the competing designers are sent in. The second goes to another model where the owner has set one, so the designs differ more. */
const DESIGN_DIRECTIONS = [
  { name: 'Smallest interface', brief: 'Make the interface as small as it can be: one to three entry points at most, each doing as much as possible for its caller.' },
  { name: 'Most flexible', brief: 'Make it flexible: support many different uses and later extension, even at the price of a larger interface.' },
  { name: 'Easiest for the common case', brief: 'Make the most common use trivial: the caller who wants the ordinary thing writes one obvious line, and everything else is secondary.' },
] as const;
const TestRepairSchema = z.object({ summary: z.string().max(1200).default(''), changed: z.array(z.object({ test: z.string().min(1).max(300), example: z.string().max(12).optional(), why: z.string().max(600).default('') })).max(40).default([]), productAtFault: z.array(z.object({ test: z.string().min(1).max(300), example: z.string().max(12).optional(), why: z.string().max(600).default('') })).max(40).default([]) });
const PremortemSchema = z.object({ risks: z.array(z.object({ title: z.string().min(1).max(200), why: z.string().max(500).default(''), likelihood: z.enum(['likely', 'possible']).catch('possible'), harm: z.string().max(500).default(''), fix: z.string().max(500).default(''), where: z.string().max(20).optional() })).max(6).default([]) });
const CompareSchema = z.object({ choice: z.enum(['A', 'B']).catch('A'), why: z.string().max(1200).default(''), forOwner: z.string().max(400).default('') });
const SeveritySchema = z.object({ ratings: z.array(z.object({ n: z.number().int().min(1).max(50), severity: z.enum(['critical', 'high', 'medium', 'low']), why: z.string().max(500).default('') })).max(20).default([]) });
const ReadinessSchema = z.object({ verdict: z.enum(['ready', 'not_ready']), summary: z.string().max(1200).default(''), findings: z.array(z.object({ severity: z.enum(['blocker', 'major', 'minor']), title: z.string().min(1).max(300), detail: z.string().max(1200).optional(), fix: z.string().max(600).optional() })).max(20).default([]) });
const Id = z.string().min(1).max(60).regex(/^[a-z0-9][a-z0-9-]*$/);
const ArchMapSchema = z.object({
  title: z.string().max(200).optional(),
  nodes: z.array(z.object({ id: Id, name: z.string().min(1).max(60), layer: z.enum(LAYERS), does: z.string().max(600).default(''), why: z.string().max(400).optional(), holds: z.string().max(400).optional(), paths: z.array(z.string().max(200)).max(12).default([]) })).min(1).max(16),
  links: z.array(z.object({ from: Id, to: Id, label: z.string().max(120).optional() })).max(30).default([]),
  decisions: z.array(z.object({ title: z.string().min(1).max(200), node: z.string().max(60).optional(), chose: z.string().max(500).default(''), rejected: z.string().max(500).optional(), cost: z.string().max(300).optional(), lockIn: z.string().max(300).optional() })).max(20).default([]),
  walkthroughs: z.array(z.object({ example: z.string().max(20).optional(), title: z.string().min(1).max(160), steps: z.array(z.object({ node: z.string().max(60), text: z.string().min(1).max(400) })).min(1).max(10) })).max(6).default([]),
});
const SketchesSchema = z.object({
  applicable: z.boolean().default(true),
  screens: z.array(z.object({ id: Id, name: z.string().min(1).max(80), purpose: z.string().max(400).optional(), elements: z.array(z.object({ type: z.enum(ELEMENT_TYPES).catch('text'), label: z.string().max(300).default(''), note: z.string().max(300).optional(), primary: z.boolean().optional() })).max(14).default([]) })).max(14).default([]),
  flows: z.array(z.object({ from: Id, to: Id, action: z.string().max(160).optional() })).max(30).default([]),
});
const RetrospectiveSchema = z.object({ outcomes: z.array(z.object({ statement: z.string().max(300), met: z.enum(['yes', 'no', 'unknown']).catch('unknown'), evidence: z.string().max(400).default('') })).max(5).default([]), summary: z.string().max(1200).default(''), wentWell: z.array(z.string().max(400)).max(4).default([]), stuck: z.array(z.object({ what: z.string().max(400), why: z.string().max(400), cost: z.string().max(300).optional() })).max(5).default([]), unblockedBy: z.array(z.string().max(400)).max(4).default([]), nextTime: z.array(z.string().max(400)).max(5).default([]), lessons: z.array(z.string().max(400)).max(4).default([]) });
const DiagnosisSchema = z.object({ cause: z.enum(STUCK_CAUSES), explanation: z.string().min(1).max(2000), evidence: z.string().max(4000).default(''), suggestion: z.string().max(3000).default(''), lesson: z.string().max(400).default(''), reproduce: z.string().max(600).default(''), considered: z.array(z.string().max(500)).max(4).default([]) });
const EnvCheckSchema = z.object({ summary: z.string().max(600).default(''), problems: z.array(z.object({ command: z.string().max(300), reason: z.string().max(600), kind: z.string().max(40).default('other') })).max(10).default([]) });
const DONE = { discover: 'discoverDone', spec: 'specDone', ideas: 'ideasDone' } as const;
const STOPPED = { discover: 'discoverStopped', spec: 'specStopped', ideas: 'ideasStopped' } as const;
const stopped = (project: Project, stage: Stage) => Boolean(project.clarify[STOPPED[stage]]);
const lastRound = (project: Project, stage: Stage) => Math.max(0, ...project.questions.filter((q) => q.stage === stage).map((q) => q.round));
const mayAskMore = (project: Project, stage: Stage) => !stopped(project, stage) && lastRound(project, stage) < getSettings().maxQuestionRounds;

function clearOpenItems(ws: string): void {
  fs.rmSync(path.join(ws, OPEN_FILE), { force: true });
}

/** Tells the writing agent what to do with anything it cannot settle from the answers. */
function openPolicy(project: Project, stage: Stage): string {
  return mayAskMore(project, stage)
    ? `Do not write assumptions or open questions into the document, and do not decide unsettled points yourself. For every point you would otherwise have to assume, add a question to \`${OPEN_FILE}\`, in this shape, with the assumption you would have made as the recommended answer:\n\n\`\`\`json\n{"questions":[{"id":"q1","title":"a few words naming the decision","context":"background, if needed","question":"one short question","why":"...","options":["...","..."],"recommended":"..."}]}\n\`\`\`\n\nThe product owner will answer and you will be asked to write the document again. If nothing is unsettled, write \`{"questions":[]}\`.`
    : 'The product owner has ended the questions. For every point that is still unsettled, choose the most cautious reasonable reading and list it under a heading "Assumptions", marked as yours and not the product owner\'s.';
}

/**
 * What the agent left unsettled: the questions it handed back, plus anything
 * it wrote under an "Assumptions" or "Open questions" heading anyway. The
 * second part does not depend on the agent following its instructions.
 */
function openItems(ws: string, docs: string[]): z.infer<typeof QuestionsSchema>['questions'] {
  let listed: z.infer<typeof QuestionsSchema>['questions'] = [];
  try {
    const parsed = QuestionsSchema.safeParse(JSON.parse(fs.readFileSync(path.join(ws, OPEN_FILE), 'utf8')));
    if (parsed.success) listed = parsed.data.questions;
  } catch {
    /* no file: nothing was handed back */
  }
  const written: string[] = [];
  for (const rel of docs) {
    if (!fs.existsSync(path.join(ws, rel))) continue;
    let inSection = false;
    for (const line of fs.readFileSync(path.join(ws, rel), 'utf8').split('\n')) {
      const heading = /^\s{0,3}(#{1,6}\s+|\*\*)(.+?)(\*\*)?:?\s*$/.exec(line);
      if (heading) {
        inSection = /assumption|open question|unknown|to be (decided|confirmed)|tbd/i.test(heading[2]!);
        continue;
      }
      const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
      if (inSection && item && !/^\W*(none|n\/a|nothing|no open questions|no assumptions)\b/i.test(item[1]!)) written.push(item[1]!.replace(/\*\*/g, '').trim());
    }
  }
  const fromDoc = written.slice(0, 12).map((text, i) => ({
    id: `d${i}`,
    title: 'An assumption to confirm',
    context: `The analyst wrote this down without asking you: "${text.slice(0, 400)}"`,
    question: 'Is that what you want?',
    why: 'It was recorded as an assumption or open question. It should be your decision.',
    options: ['Yes, that is right', 'No (I will explain below)'],
    recommended: 'Yes, that is right',
  }));
  return [...listed, ...fromDoc].slice(0, 12);
}

/** If the written document still rests on assumptions, turn them into the next round. Returns true if it did. */
function reopenForAssumptions(project: Project, stage: Stage, docs: string[]): boolean {
  if (!mayAskMore(project, stage)) return false;
  const items = openItems(project.workspace, docs);
  if (items.length === 0) return false;
  const round = lastRound(project, stage) + 1;
  let n = project.questions.length;
  project.questions.push(...items.map((q) => ({ ...q, id: `q${++n}`, round, stage })));
  // The answers may open further decisions, so the interview itself resumes before the document is rewritten.
  project.clarify[DONE[stage]] = false;
  project.status = 'awaiting_answers';
  return true;
}

function remainingNote(project: Project, stage: Stage, docs: string[]): string {
  const n = openItems(project.workspace, docs).length;
  if (n === 0) return '';
  return `**${n} point(s) are still assumptions**, because ${stopped(project, stage) ? 'you ended the questions' : 'the limit on question rounds was reached'}. They are listed in the document. Use "Request changes" to settle any of them.`;
}

const answersText = (project: Project, stage: Stage) =>
  project.questions.filter((q) => q.stage === stage).map((q) => `- (round ${q.round}) **${q.question}**\n  ${q.answer ?? ''}`).join('\n');

/**
 * One round of the interview: ask everything that can be asked now, given all
 * answers so far. Returns true if the product owner has new questions to answer.
 * The interview ends when the agent has nothing left to ask, the owner ends it,
 * or the round limit is reached.
 */
async function askNextRound(project: Project, stage: Stage, task: 'questions' | 'spec_questions' | 'idea_questions', extra: Record<string, string> = {}): Promise<boolean> {
  const done = () => {
    project.clarify[DONE[stage]] = true;
    persist(project);
    return false;
  };
  const asked = project.questions.filter((q) => q.stage === stage);
  const round = Math.max(0, ...asked.map((q) => q.round)) + 1;
  if (round > getSettings().maxQuestionRounds) return done();
  const out = await runAgentForJson(project, { role: 'analyst', task, round, outputFile: '.harness/tmp/questions.json', vars: { answers: answersText(project, stage) || '(nothing has been asked yet)', round: String(round), ...extra } }, QuestionsSchema);
  if (out.questions.length === 0) return done();
  let n = project.questions.length;
  // Ids are assigned here so they stay unique across rounds whatever the agent writes.
  project.questions.push(...out.questions.map((q) => ({ ...q, id: `q${++n}`, round, stage })));
  project.status = 'awaiting_answers';
  return true;
}

/** Lessons and facts about the working environment that every developer and QA engineer on the project should start from. */
const teamKnowledge = (p?: Project): string => {
  if (!p) return '';
  const lessons = [...loadGlobalLessons().map((l) => l.text), ...(p.lessons ?? []).map((l) => l.text)];
  const env = p.environment?.problems ?? [];
  return [
    lessons.length ? `\n\n**Lessons this team has already learned. Apply them:**\n${[...new Set(lessons)].map((l) => `- ${l}`).join('\n')}` : '',
    env.length ? `\n\n**Known about the place you work in:** these checks cannot run there, so do not try to and do not treat it as a problem with the product. The harness runs them itself afterwards and sends you the output if anything fails.\n${env.map((e) => `- \`${e.command}\`: ${e.reason}`).join('\n')}` : '',
  ].join('');
};

const ticketVars = (t: Ticket, examples: Example[], answers: Project['ownerAnswers'] = [], project?: Project) => ({
  ticketId: t.id,
  ticketTitle: t.title,
  testProblem: t.testProblem ? `## These tests were written before and have to be corrected\n\nA test for this ticket already exists and was found to be wrong or unreliable. What was reported:\n\n${t.testProblem}\n\nRead the existing test files for these examples and the report above. Check the report yourself; do not take it on trust. Then correct the existing files so that each test fails only when the product really does not do what its example says, and passes reliably when it does. Do not weaken a test to make it pass: the example decides what is right. If the report is mistaken and the test is correct, leave the test as it is and say so in your final message.` : '',
  ticketDescription: t.description + teamKnowledge(project) + (answers.length ? `\n\n**What the product owner has already told the team during the build. These answers are binding; do not ask for them again:**\n${answers.map((a) => `- (asked on ${a.ticketId}: ${a.asked.replace(/\s+/g, ' ').slice(0, 300)})\n  Answer: ${a.answer.replace(/\n/g, '\n  ')}`).join('\n')}` : ''),
  ticketAcceptance: t.acceptance.map((a) => `- ${a}`).join('\n') || '- (see the examples)',
  ticketExamples: examplesText(examples.filter((e) => t.examples.includes(e.id))) || '- (this ticket has no examples of its own)',
  ticketPaths: t.allowedPaths.map((p) => `- \`${p}\``).join('\n'),
});

// ---------- further ideas, and the one approval of the specification ----------

const ideaLines = (ideas: Idea[]) => ideas.map((i) => `- **${i.id} ${i.title}** (${i.effort} effort): ${i.description} Benefit: ${i.benefit}`).join('\n');

/** The inventory of everything suggested and what the owner decided. Generated, so it always matches the decisions. */
function writeIdeasDoc(project: Project): void {
  const items = project.ideas?.items ?? [];
  const section = (title: string, intro: string, decision: IdeaDecision) => {
    const list = items.filter((i) => i.decision === decision);
    return [`## ${title}`, '', intro, '', ...(list.length ? list.map((i) => `- **${i.id} ${i.title}** (${i.effort} effort)\n  ${i.description}\n  *Benefit:* ${i.benefit}`) : ['- None.']), ''];
  };
  const lines = [
    '# Ideas and what was decided',
    '',
    'Suggestions made after the specification was drafted, sorted by the product owner. This file is the backlog for later versions.',
    '',
    ...section('In this version', 'Chosen to be built now. They are part of the specification.', 'now'),
    ...section('For a later version', 'Wanted, but not yet. Not part of the specification, and nothing in this version depends on them.', 'later'),
    ...section('Not wanted', 'Considered and dropped, so they are not suggested again.', 'no'),
  ];
  fs.mkdirSync(path.join(project.workspace, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(project.workspace, 'docs/ideas.md'), lines.join('\n'));
}

/**
 * The Ideas stage. With the specification drafted, the analyst suggests what
 * else the product could do. What gets built is the owner's decision alone, so
 * this stops at every autonomy level. Ideas chosen for now are discussed in
 * further question rounds and written into the specification; the owner then
 * approves the final specification once.
 */
async function ideasStage(project: Project): Promise<void> {
  const ws = project.workspace;
  await checkoutMain(ws);

  if (!project.ideas) {
    const out = await runAgentForJson(project, { role: 'analyst', task: 'ideas', outputFile: '.harness/tmp/ideas.json' }, IdeasSchema);
    project.ideas = { items: out.ideas, decided: out.ideas.length === 0 };
    persist(project);
  }
  if (!project.ideas.decided) {
    project.gate = { stage: 'ideas', title: `${project.ideas.items.length} further idea(s) for the product`, summary: gateText(
      ['What this is', ['The specification so far covers what you asked for.', 'These are further things the product could do, suggested by the analyst.']],
      ['What to do', ['For each idea choose: build it now, keep it for a later version, or drop it.', 'Choosing none is fine.']],
      ['What happens next', ['Ideas you choose to build now are discussed with you in a few more questions before they are added.', 'Then you approve the final specification.']],
    ), artifacts: [], reasons: ['Only you decide what is added to the product, at every autonomy level.'] };
    project.status = 'awaiting_approval';
    return;
  }

  const now = project.ideas.items.filter((i) => i.decision === 'now');
  if (project.ideas.items.length > 0) {
    writeIdeasDoc(project);
    await commitAll(ws, 'docs: ideas and decisions');
  }

  if ((now.length > 0 && !project.ideas.merged) || project.feedback.ideas) {
    if (now.length > 0 && !project.ideas.merged) {
      // Each chosen idea opens decisions of its own; those are the owner's too.
      if (!project.clarify.ideasDone && (await askNextRound(project, 'ideas', 'idea_questions', { ideas: ideaLines(now) }))) return;
    }
    const additions = now.length ? `The product owner chose to add these to this version. Write them into the specification as user stories with key examples, exactly like the rest:\n\n${ideaLines(now)}\n\nTheir decisions about them:\n\n${answersText(project, 'ideas') || '(no further decisions were needed)'}` : '';
    clearOpenItems(ws);
    const out = await runAgentForJson(project, { role: 'analyst', task: 'spec', outputFile: 'docs/examples.json', vars: { feedback: [additions, feedbackBlock(project.feedback.ideas)].filter(Boolean).join('\n\n'), answers: answersText(project, 'spec') || '(none were needed)', openPolicy: openPolicy(project, 'ideas') } }, ExamplesSchema);
    requireFile(ws, 'docs/spec.md', 'analyst');
    if (reopenForAssumptions(project, 'ideas', ['docs/spec.md'])) {
      await commitAll(ws, 'docs: draft specification with chosen ideas');
      return;
    }
    project.examples = out.examples;
  if (out.outcomes.length > 0 || !project.outcomes) project.outcomes = out.outcomes.map((x, i) => ({ ...x, id: `O${i + 1}`, examples: x.examples.filter((e) => out.examples.some((k) => k.id === e)) }));
    writeExamplesDoc(ws, project.examples, 1);
    project.ideas.merged = true;
    await commitAll(ws, 'docs: specification with chosen ideas');
  }

  const later = project.ideas.items.filter((i) => i.decision === 'later').length;
  finishStage(project, 'ideas', {
    title: 'Specification',
    summary: gateText(
      ['What this is', [`The contract for the first version: ${plural(project.examples.length, 'concrete example')} of correct behaviour.`, now.length > 0 && `It includes the ${plural(now.length, 'idea')} you chose to build now.`, 'Anything not listed will not be built.']],
      ['What to check', ['Read the examples as a user would: is each one what you want to happen?', 'Is a situation you care about missing?']],
      ['Worth knowing', [later > 0 && `${later} idea(s) are kept for a later version in the ideas inventory.`, remainingNote(project, 'ideas', ['docs/spec.md'])]],
      ['What your approval does', ['The examples are frozen. Agents cannot change them.', 'Any request to change them later comes back to you.']],
    ),
    artifacts: existing(ws, ['docs/spec-examples.md', 'docs/spec.md', 'docs/ideas.md']),
  });
}

// ---------- verification of exact commits ----------

/** Run the project's checks on a clean copy of one commit. */
export const verify = (project: Project, ref = 'HEAD', only?: Parameters<typeof verifyCommit>[3]): Promise<Verified> => verifyCommit(project.workspace, ref, verifyDir(project.id), only);

const exampleEvidence = (v: Verified, ids: string[]) => parseExampleResults(v.results.find((r) => r.name === 'acceptance')?.output ?? '', ids);

export function rememberVerified(project: Project, tree: string): void {
  const p = (project.progress ??= {});
  p.verifiedTrees = [...new Set([...(p.verifiedTrees ?? []), tree])].slice(-30);
}

/**
 * Before a ticket starts, make sure the main branch itself passes its checks.
 * Otherwise a failure that was already there would be blamed on the ticket and
 * the developer would spend its attempts on something it did not break.
 */
export async function ensureBaseline(project: Project, ticket: Ticket): Promise<void> {
  if (!project.tickets.some((t) => t.status === 'done')) return; // nothing has been built yet, so there is nothing to protect
  const tree = await treeOf(project.workspace, 'main');
  if (project.progress?.verifiedTrees?.includes(tree)) return; // this exact content already passed
  const base = await verify(project, 'main');
  if (!base.ok) {
    throw new Error(`The main branch already fails its checks (commit ${base.sha.slice(0, 8)}) before ticket ${ticket.id} was started, so this is not that ticket's doing. It has to be fixed first:\n\n${describeFailures(base.results).slice(0, 1500)}`);
  }
  rememberVerified(project, base.tree);
  persist(project);
}

/** The last line of some output that says something, for a one-line summary of a failure. */
const lastMeaningfulLine = (output: string) => output.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && !/^[#\-=\s]*$/.test(l)).slice(-1)[0]?.slice(0, 200) ?? '';

export const branchOf = (ticket: Ticket) => `ticket/${ticket.id.toLowerCase()}`;
const ticketDir = (project: Project, ticket: Ticket) => workDir(project.id, `ticket-${ticket.id}`);

/** Check the commit that is checked out in one working copy. */
const verifyAt = async (project: Project, dir: string, only?: Parameters<typeof verifyCommit>[3]): Promise<Verified> => verifyCommit(project.workspace, await shaOf(dir, 'HEAD'), verifyDir(project.id), only);

function rethrowFirst(results: PromiseSettledResult<unknown>[]): void {
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Run one agent in its own throwaway copy of the main branch, so that agents
 * working at the same time cannot disturb each other or the project folder.
 * `inputs` are working papers (not in git) the agent needs to read.
 */
async function runIsolated(project: Project, job: AgentJob, name: string, inputs: string[] = []) {
  const ws = project.workspace;
  const dir = workDir(project.id, `run-${name}`);
  await commitAll(ws, 'chore: checkpoint before parallel runs');
  await checkoutClean(ws, await shaOf(ws, 'HEAD'), dir);
  try {
    fs.mkdirSync(path.join(dir, '.harness', 'tmp'), { recursive: true });
    for (const f of inputs) if (fs.existsSync(path.join(ws, '.harness', 'tmp', f))) fs.copyFileSync(path.join(ws, '.harness', 'tmp', f), path.join(dir, '.harness', 'tmp', f));
    return await runAgent(project, { ...job, cwd: dir });
  } finally {
    await removeClean(ws, dir);
  }
}

// ---------- the Build stage: tickets in waves ----------

/** What building one ticket produced, for the engine to act on once the whole wave has finished. */
interface TicketOutcome {
  /** Reasons the owner must approve this ticket whatever the autonomy level. */
  reasons: string[];
  /** Set when the developer stopped to ask the owner something. */
  escalation?: Gate;
  sha: string;
}

/**
 * Tickets that can be built now, up to the limit: their dependencies are
 * finished, and no two of them may touch the same files, since each is built
 * in its own copy without seeing the others.
 */
export function pickWave(tickets: Ticket[], limit: number): Ticket[] {
  const done = (id: string) => tickets.find((t) => t.id === id)?.status === 'done';
  const wave: Ticket[] = [];
  for (const t of tickets) {
    if (wave.length >= limit) break;
    if (t.kind === 'refactor' || t.status !== 'todo' || !t.dependsOn.every(done)) continue;
    if (wave.some((w) => pathsOverlap(w.allowedPaths, t.allowedPaths))) continue;
    wave.push(t);
  }
  return wave;
}

async function buildStage(project: Project): Promise<void> {
  const ws = project.workspace;
  if (presentQueuedGate(project)) {
    persist(project);
    return draftAhead(project); // the owner decides in their own time; the team does not sit idle meanwhile
  }
  if (project.pendingAmendment) await amendSpec(project);
  if (project.tickets.some((t) => t.status !== 'done') && (await prepareBuild(project))) return;
  await sideList(project);
  await syncRealDoc(project); // if the owner had the real places looked at meanwhile, the notes reach the team from here on
  const wave = pickWave(project.tickets, getSettings().parallelAgents);
  if (wave.length > 0) return runWave(project, wave);

  const features = project.tickets.filter((t) => t.kind !== 'refactor');
  if (!features.every((t) => t.status === 'done')) throw new Error('Some tickets can never start because the tickets they depend on are not finished. Check the ticket plan.');
  // Whatever the owner decided while the team built goes into the product now, before it is tested.
  if (planPolish(project)) return;
  // Evidence about the integrated result, not about each ticket in isolation.
  await checkoutMain(ws);
  const combined = await verify(project, 'main');
  project.integration = combined.results;
  // The combined run is the last word on every example, whatever each ticket saw on its own.
  for (const t of project.tickets) t.exampleResults = exampleEvidence(combined, t.examples);
  persist(project);
  if (!combined.ok) throw new Error(`All tickets are merged, but the checks fail on the combined result (commit ${combined.sha.slice(0, 8)}):\n\n${describeFailures(combined.results).slice(0, 1500)}`);
  rememberVerified(project, combined.tree);
  advance(project);
}

/** The QA engineer writes a ticket's acceptance tests, and those files become off limits to developers. */
async function writeAcceptance(project: Project, ticket: Ticket, dir: string, vars: Record<string, string>, label?: string): Promise<void> {
  const beforeTests = await shaOf(dir, 'HEAD');
  await runAgent(project, { role: 'tester', task: 'acceptance', ticket, vars, cwd: dir, label });
  await commitAll(dir, `${ticket.id}: acceptance tests`);
  // The test files the QA engineer just created are now off limits to every developer.
  const written = (await addedBetween(dir, beforeTests, await shaOf(dir, 'HEAD'))).filter((f) => f.startsWith('acceptance/'));
  project.protectedTests = [...new Set([...(project.protectedTests ?? []), ...written])];
  ticket.warnings = (ticket.warnings ?? []).filter((w) => !w.startsWith('Acceptance tests passed before'));
  if (ticket.attempts === 0 && (await verifyAt(project, dir, ['acceptance'])).ok) {
    ticket.warnings.push('Acceptance tests passed before any code was written. They may not really test the behaviour; look at them before trusting this ticket.');
  }
  ticket.acceptanceWritten = true;
  ticket.testProblem = undefined;
  ticket.testsSha = await shaOf(dir, 'HEAD');
  persist(project);
}

/** A ticket whose work is finished and checked, and only waits for the owner or for its turn to be merged. */
function settled(project: Project, id: string): 'done' | 'ready' | 'no' {
  const t = project.tickets.find((x) => x.id === id);
  if (!t) return 'no';
  if (t.status === 'done') return 'done';
  const asking = [project.gate, ...(project.pendingGates ?? [])].some((g) => g?.ticketId === id && g.escalation);
  if (t.status === 'awaiting_approval' && t.evidence && !asking) return 'ready';
  return t.draft?.ready && t.status === 'todo' ? 'ready' : 'no';
}

/** Tickets that could be drafted now: everything they depend on is finished and checked, but not all of it is merged. */
export function pickDrafts(project: Project, limit: number): Ticket[] {
  const picked: Ticket[] = [];
  for (const t of project.tickets) {
    if (picked.length >= limit) break;
    if (t.kind === 'refactor' || t.status !== 'todo' || t.draft || t.attempts > 0 || t.feedback) continue;
    const deps = t.dependsOn.map((d) => settled(project, d));
    if (deps.length === 0 || deps.includes('no') || deps.every((d) => d === 'done')) continue;
    if (picked.some((w) => pathsOverlap(w.allowedPaths, t.allowedPaths))) continue;
    picked.push(t);
  }
  return picked;
}

/** Drafting spends allowance on work that may be redone, so it stops when any account the builders use is getting full. */
function roomForDrafts(project: Project): boolean {
  if (project.demo) return true;
  const settings = getSettings();
  const builders = (['backend', 'frontend', 'devops', 'tester', 'reviewer'] as const).map((r) => settings.roles[r]);
  return builders.every((a) => (fullestWindow(a) ?? 0) < 0.7);
}

/**
 * While a finished ticket waits for the owner, start the tickets that depend on
 * it, as drafts built on top of its unmerged work. When the owner approves and
 * it is merged, each draft only has to be brought up to date. Nothing drafted is
 * merged or put in front of the owner before its turn. Never throws.
 */
async function draftAhead(project: Project): Promise<void> {
  if (draftTiming() === 'off') return;
  try {
    const limit = getSettings().parallelAgents;
    while (project.status === 'awaiting_approval' && roomForDrafts(project)) {
      const drafts = pickDrafts(project, limit);
      if (drafts.length === 0) return;
      const baseSha = await shaOf(project.workspace, 'main');
      const started: Ticket[] = [];
      for (const t of drafts) {
        const on = t.dependsOn.filter((d) => settled(project, d) === 'ready');
        const fits = await branchWorkspaceFrom(project.workspace, branchOf(t), ticketDir(project, t), on.map((d) => branchOf(project.tickets.find((x) => x.id === d)!)));
        if (!fits) {
          t.draft = { on, at: new Date().toISOString(), note: 'The tickets it depends on could not be combined, so it was not drafted.' };
          continue;
        }
        t.draft = { on, at: new Date().toISOString() };
        t.status = 'in_progress';
        started.push(t);
      }
      persist(project);
      if (started.length === 0) return;
      const results = await mapLimit(started, started.length, (t) => buildTicket(project, t, ticketDir(project, t), baseSha, true));
      for (const [i, t] of started.entries()) {
        const result = results[i]!;
        // Whatever came of it, the ticket goes back to waiting for its turn. A request to the owner raised by a draft is dropped: it will be raised again, if still needed, when the ticket is really built.
        t.draft!.ready = result.status === 'fulfilled' && !result.value.escalation;
        if (!t.draft!.ready) t.draft!.note = result.status === 'rejected' ? 'The draft did not pass its checks yet. It will be continued when its turn comes.' : 'The draft stopped on a question. It will be asked when its turn comes.';
        t.status = 'todo';
        t.lastFailure = undefined;
        t.evidence = undefined;
      }
      persist(project);
    }
  } catch {
    // Drafting is a way to save time. It is never a reason for the project to stop.
    for (const t of project.tickets) if (t.draft && t.status === 'in_progress') t.status = 'todo';
    persist(project);
  }
}

const draftTiming = () => getSettings().draftTiming ?? 'early';

/**
 * The earliest kind of draft: a ticket is started while the tickets it depends
 * on are still being built, by a spare agent. Their code does not exist yet, so
 * the draft is written against the shared definitions and the architecture, and
 * it is not checked: one go by the developer, then it waits. When its turn
 * comes, the merged work is brought in, the checks run, and the developer
 * repairs only what does not fit. Returns how many agents it used.
 */
async function earlyDrafts(project: Project, wave: Ticket[], spare: number): Promise<number> {
  if (spare <= 0 || draftTiming() !== 'early' || !roomForDrafts(project)) return 0;
  const inWave = new Set(wave.map((t) => t.id));
  const picked: Ticket[] = [];
  for (const t of project.tickets) {
    if (picked.length >= spare) break;
    if (t.kind === 'refactor' || t.status !== 'todo' || t.draft || t.attempts > 0 || t.feedback || inWave.has(t.id)) continue;
    if (!t.dependsOn.some((d) => inWave.has(d)) || !t.dependsOn.every((d) => inWave.has(d) || project.tickets.find((x) => x.id === d)?.status === 'done')) continue;
    // Two agents changing the same files at the same moment only produce conflicts.
    if ([...wave, ...picked].some((w) => pathsOverlap(w.allowedPaths, t.allowedPaths))) continue;
    picked.push(t);
  }
  for (const t of picked) {
    t.draft = { on: t.dependsOn.filter((d) => inWave.has(d)), at: new Date().toISOString(), early: true };
    t.status = 'in_progress';
  }
  if (picked.length) persist(project);
  await mapLimit(picked, Math.max(1, picked.length), async (t) => {
    const dir = ticketDir(project, t);
    try {
      await branchWorkspace(project.workspace, branchOf(t), dir);
      const vars = ticketVars(t, project.examples, project.ownerAnswers, project);
      await seedProtectedTests(project);
      if (!t.acceptanceWritten && t.examples.length > 0) await writeAcceptance(project, t, dir, vars, 'draft');
      t.attempts++;
      const ahead = `\n\n**You are building this ahead of its turn.** Ticket(s) ${t.draft!.on.join(', ')}, which this one depends on, are being built by someone else right now, and their code is not here yet. Build your part against the shared definitions in the project and the architecture document. Where your tests need their behaviour, use a small stand-in inside the tests, never in the product code. Do not build their part. Checks that need their real code may fail for now: that is expected, and is dealt with when their work is merged. Do not ask the product owner anything in this run.`;
      await runAgent(project, { role: t.discipline, task: 'implement', ticket: t, cwd: dir, label: 'draft', vars: { ...vars, ticketDescription: vars.ticketDescription + ahead, problem: '' } });
      readEscalation(dir); // a question raised by a draft is dropped; it is raised again, if still needed, when the ticket is really built
      await commitAll(dir, `${t.id}: draft ahead of ${t.draft!.on.join(', ')}`);
    } catch {
      t.draft!.note = 'The draft could not be finished. The ticket is built in the ordinary way when its turn comes.';
    }
    t.status = 'todo';
    persist(project);
  });
  return picked.length;
}

/** Write the acceptance tests of tickets that have to wait for this wave, while the wave is being built. */
async function testsAhead(project: Project, wave: Ticket[], spare: number): Promise<void> {
  if (spare <= 0 || !roomForDrafts(project)) return;
  const inWave = new Set(wave.map((t) => t.id));
  const next = project.tickets
    .filter((t) => t.kind !== 'refactor' && t.status === 'todo' && !t.acceptanceWritten && t.examples.length > 0 && !t.draft && t.attempts === 0 && !inWave.has(t.id))
    .filter((t) => t.dependsOn.every((d) => inWave.has(d) || project.tickets.find((x) => x.id === d)?.status === 'done'))
    .slice(0, spare);
  await mapLimit(next, Math.max(1, next.length), async (t) => {
    try {
      const dir = ticketDir(project, t);
      await branchWorkspace(project.workspace, branchOf(t), dir);
      await writeAcceptance(project, t, dir, ticketVars(t, project.examples, project.ownerAnswers, project), 'ahead of its turn');
      t.testsAhead = true;
      persist(project);
    } catch {
      // The tests are simply written when the ticket's turn comes.
    }
  });
}

/**
 * Build several tickets at the same time, each in its own copy of the code,
 * then deal with the results one after another: merging is never done in
 * parallel, because each merge changes what the next ticket has to fit onto.
 */
async function runWave(project: Project, wave: Ticket[]): Promise<void> {
  const ws = project.workspace;
  await commitAll(ws, 'chore: checkpoint');
  await checkoutMain(ws);
  await ensureBaseline(project, wave[0]!);
  const baseSha = await shaOf(ws, 'main');
  for (const t of wave) {
    t.status = 'in_progress';
    await branchWorkspace(ws, branchOf(t), ticketDir(project, t));
  }
  persist(project);

  const spare = getSettings().parallelAgents - wave.length;
  // Spare agents start the tickets that wait for this wave: as drafts where that is allowed, otherwise their tests.
  const ahead = earlyDrafts(project, wave, spare).then((used) => testsAhead(project, wave, spare - used)).catch(() => undefined);
  const results = await mapLimit(wave, wave.length, (t) => buildTicket(project, t, ticketDir(project, t), baseSha));

  const problems: string[] = [];
  for (const [i, ticket] of wave.entries()) {
    const result = results[i]!;
    if (result.status === 'fulfilled') await settleTicket(project, ticket, result.value);
    else problems.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
    persist(project);
  }
  const waiting = presentQueuedGate(project);
  if (waiting) persist(project); // the owner sees what waits for them straight away
  await ahead;
  // Finished tickets are merged and approvals are queued before a failure is reported, so nothing that succeeded is lost.
  if (problems.length > 0) throw new Error(problems.join('\n\n'));
  if (waiting) {
    persist(project);
    await draftAhead(project);
  }
}

type Points = (string | false | undefined | null)[];
/** Every approval is laid out the same way: short headlines, each over a few short points. Empty sections are left out. */
export function gateText(...parts: [heading: string, points: Points][]): string {
  return parts
    .map(([h, items]) => [h, items.filter((i): i is string => !!i && i.trim() !== '')] as const)
    .filter(([, items]) => items.length > 0)
    .map(([h, items]) => `### ${h}\n\n${items.map((i) => `- ${i.trim()}`).join('\n')}`)
    .join('\n\n');
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What the owner reads when a finished ticket waits for approval: headlines and
 * short points, product first. The technical record stays one click away.
 */
export function ticketGateSummary(ticket: Ticket, sha: string): string {
  const review = ticket.review;
  const own = review?.forOwner;
  const bullets = (items: string[]) => items.filter((i) => i.trim() !== '').map((i) => `- ${i}`).join('\n');
  const checks = ticket.checks ?? [];
  const minor = review?.findings.filter((f) => f.severity === 'minor').length ?? 0;
  const tests = Object.values(ticket.exampleResults ?? {});
  const proven = tests.filter((t) => t.state === 'passed').length;
  const parts: string[] = [];
  if (own?.adds.length) parts.push(`### What this adds to the product\n\n${bullets(own.adds)}`);
  else if (review?.summary) parts.push(`### What the reviewer says\n\n${bullets(sentences(review.summary).slice(0, 8))}`);
  parts.push(
    `### How it was checked\n\n${bullets([
      checks.length ? `All ${checks.length} automatic checks passed on a clean copy of the code (${checks.map((c) => c.name).join(', ')}).` : 'The automatic checks passed on a clean copy of the code.',
      ...(ticket.examples.length ? [`${proven} of the ${ticket.examples.length} approved example(s) for this ticket are proven by a passing test.`] : []),
      ticket.mutation && ticket.mutation.tested > 0 && ticket.mutation.unnoticed.length === 0 ? `A spot check put ${ticket.mutation.tested} small deliberate faults into the code, and the tests caught every one${ticket.mutation.strengthened ? ` (after the tests were sharpened for ${ticket.mutation.strengthened})` : ''}.` : '',
      `A second agent, which did not write the code, reviewed it and ${review?.verdict === 'approve' ? 'approved it' : 'asked for changes that were then made'}.`,
      ticket.screens?.length ? `${ticket.screens.length} picture(s) of the real product were taken from this exact version. They are shown below.` : '',
      ticket.secondReview ? 'Because this ticket touches a sensitive area, another independent reviewer checked it as well, and also passed it.' : '',
      ...(own?.checked ?? []).map((c) => `Confirmed by the reviewer: ${c}`),
    ])}`,
  );
  const know = [...(own?.toKnow ?? []), ...(ticket.mutation?.unnoticed.length ? [`A spot check put ${ticket.mutation.tested} small deliberate faults into this ticket's code. The tests did not notice ${ticket.mutation.unnoticed.length} of them, so part of this code is not really tested.`] : []), ...(minor ? [`The reviewer left ${minor} small remark(s). None of them blocks this ticket. They are listed under the technical details.`] : []), ...(ticket.warnings ?? [])];
  if (know.length) parts.push(`### Worth knowing\n\n${bullets(know)}`);
  parts.push(`### What your approval does\n\n${bullets(['It adds this work to the main version of the product.', 'If something is wrong, choose "Request changes" and say what in your own words.'])}`);
  return `${parts.join('\n\n')}\n\nChecked version of the code: \`${sha.slice(0, 8)}\``;
}

/** Act on a finished ticket: ask the owner where that is required, otherwise merge it. */
async function settleTicket(project: Project, ticket: Ticket, outcome: TicketOutcome): Promise<void> {
  const queue = (project.pendingGates ??= []);
  if (outcome.escalation) {
    ticket.status = 'awaiting_approval';
    queue.push(outcome.escalation);
  } else if (outcome.reasons.length > 0 || gateRequired(project.autonomy, 'ticket')) {
    ticket.status = 'awaiting_approval';
    queue.push({ stage: project.stage, ticketId: ticket.id, title: `Ticket ${ticket.id}: ${ticket.title}`, summary: ticketGateSummary(ticket, outcome.sha), artifacts: [], reasons: outcome.reasons.length ? outcome.reasons : undefined });
  } else {
    await mergeTicket(project, ticket);
  }
}

/**
 * Projects started before the QA engineer's tests were tracked individually:
 * work the list out from history, where those commits are recognisable.
 */
async function seedProtectedTests(project: Project): Promise<void> {
  if (project.protectedTests !== undefined) return;
  project.protectedTests = await addedByCommits(project.workspace, ': acceptance tests$', 'acceptance/');
  persist(project);
}

const HANDOFF_FILE = '.harness/tmp/handoff.md';

/**
 * A fresh agent session knows nothing of the attempts before it. Before each
 * repair the harness writes down, from its own records, what a newcomer needs:
 * the goal, the limits, what has changed, which checks ran and how they ended,
 * what was already tried, and the one thing to do next. The full output of
 * every check is saved beside it, so the agent can search a log for the one
 * failure it cares about instead of being handed all of it.
 */
async function writeHandoff(project: Project, ticket: Ticket, dir: string, next: string): Promise<void> {
  const tmp = path.join(dir, '.harness', 'tmp');
  fs.mkdirSync(path.join(tmp, 'checks'), { recursive: true });
  for (const c of ticket.checks ?? []) fs.writeFileSync(path.join(tmp, 'checks', `${c.name}.log`), `$ ${c.command}\nexit status: ${c.exitCode ?? (c.ok ? 0 : 'non-zero')}\n\n${c.output}\n`);
  const examples = project.examples.filter((e) => ticket.examples.includes(e.id));
  const lines = [
    `# Handoff: ticket ${ticket.id}`,
    '',
    'You are picking this ticket up from an earlier session. This file was written by the harness from its records, not by an agent.',
    '',
    '## Goal',
    `${ticket.title}. ${ticket.description}`,
    ...(examples.length ? ['', 'Done means these examples hold:', examplesText(examples)] : []),
    '',
    '## Limits',
    `- You may change only: ${ticket.allowedPaths.join(', ')}`,
    `- You may not change: the specification, \`.harness/checks.json\`, or the acceptance tests the QA engineer wrote${project.protectedTests?.length ? ` (${project.protectedTests.join(', ')})` : ''}.`,
    '',
    '## What has changed so far (compared with the main branch)',
    '```',
    (await diffStatFromMain(dir)) || '(nothing yet)',
    '```',
    'Inspect it with `git diff main...HEAD`.',
    '',
    '## Checks already run on the latest attempt',
    ...((ticket.checks ?? []).length ? ticket.checks!.map((c) => `- ${c.name}: ${c.ok ? 'passed' : 'FAILED'} (exit status ${c.exitCode ?? '?'}) — \`${c.command}\` — full output in \`.harness/tmp/checks/${c.name}.log\``) : ['- (none yet)']),
    '',
    '## Attempts so far',
    ...((ticket.attemptLog ?? []).length ? ticket.attemptLog!.map((a) => `- Attempt ${a.n} (${a.task}): ${a.outcome.replace('_', ' ')}. ${a.error}${a.changed.length ? ` Files touched: ${a.changed.slice(0, 12).join(', ')}.` : ' No files changed.'}`) : ['- (this is the first)']),
    '',
    'Do not repeat an approach that already failed in the same way. If you are about to, stop and say why the ticket cannot be done as written.',
    '',
    '## What to do next',
    next,
    '',
  ];
  fs.writeFileSync(path.join(dir, HANDOFF_FILE), lines.join('\n'));
}

/** Plain account of a stuck ticket for the owner: the last command that failed and everything already tried. */
function stuckReport(ticket: Ticket): string {
  // One line per attempt: a later record of the same attempt replaces the earlier one.
  const log = [...new Map((ticket.attemptLog ?? []).map((a) => [a.n, a])).values()];
  const last = log.at(-1);
  const said = (ticket.checks ?? []).filter((c) => !c.ok).flatMap((c) => failureLines(c.output));
  return [
    last?.failed.length ? `Last failing command: \`${last.failed[0]!.command}\` (exit status ${last.failed[0]!.exitCode ?? '?'}).` : '',
    said.length ? `What the failing check said:\n${said.map((l) => `  ${l}`).join('\n')}\n` : '',
    'What was tried:',
    ...log.slice(-6).map((a) => `- Attempt ${a.n}: ${a.outcome.replace('_', ' ')}. ${a.error}${a.changed.length ? ` (changed ${a.changed.slice(0, 6).join(', ')})` : ' (changed nothing)'}`),
  ].filter(Boolean).join('\n');
}

/**
 * Draw the pictures the owner is shown: the architecture as boxes and lines, and
 * sketches of the screens. Each is one read-only agent run. A picture that cannot
 * be made is simply absent; it is never a reason for the project to stop.
 */
export async function drawVisuals(project: Project, which: { map?: boolean; sketches?: boolean } = { map: true, sketches: true }): Promise<void> {
  const ids = (list: { id: string }[]) => new Set(list.map((x) => x.id));
  const ws = project.workspace;
  const sha = await shaOf(ws, 'main');
  const inCopy = async <T,>(name: string, work: (dir: string) => Promise<T>): Promise<T | undefined> => {
    const dir = workDir(project.id, name);
    try {
      await checkoutClean(ws, sha, dir);
      return await work(dir);
    } catch {
      return undefined; // a picture that cannot be made is simply absent
    } finally {
      await removeClean(ws, dir).catch(() => undefined);
    }
  };
  const drawSketches = () => (which.sketches ? inCopy('sketches', (dir) => runAgentForJson(project, { role: 'ux_designer', task: 'ux_screens', cwd: dir, outputFile: '.harness/tmp/screens.json', vars: {} }, SketchesSchema)) : Promise.resolve(undefined));
  const drawMap = () => (which.map ? inCopy('arch-map', (dir) => runAgentForJson(project, { role: 'architect', task: 'arch_map', cwd: dir, outputFile: '.harness/tmp/arch-map.json', vars: {} }, ArchMapSchema)) : Promise.resolve(undefined));
  // Side by side when more than one agent may work at a time, otherwise one after the other.
  const together = getSettings().parallelAgents > 1;
  const sketchRun = drawSketches();
  const sketches = together ? undefined : await sketchRun;
  const map = await drawMap();
  const drawn = together ? await sketchRun : sketches;
  if (drawn) {
    const sketches = drawn;
    const known = ids(sketches.screens);
    project.sketches = { ...sketches, flows: sketches.flows.filter((f) => known.has(f.from) && known.has(f.to) && f.from !== f.to), at: new Date().toISOString() };
  }
  if (map) {
    const known = ids(map.nodes);
    // Lines and steps that point at a box that does not exist are dropped, not drawn to nowhere.
    project.archMap = {
      ...map,
      links: map.links.filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to),
      decisions: map.decisions.map((d) => ({ ...d, node: d.node && known.has(d.node) ? d.node : undefined })),
      walkthroughs: map.walkthroughs.map((w) => ({ ...w, steps: w.steps.filter((st) => known.has(st.node)) })).filter((w) => w.steps.length > 0),
      at: new Date().toISOString(),
    };
  }
  persist(project);
}

const drawing = new Set<string>();
/** The owner asks for the pictures to be drawn (again), for a project whose architecture already exists. */
export async function redrawVisuals(id: string): Promise<Project> {
  notWhileAdvising(id);
  const project = mustLoad(id);
  if (live.has(id)) throw new Error('The team is working right now. Draw the pictures when it stops for you, or when it is finished.');
  if (!fs.existsSync(path.join(project.workspace, 'docs/architecture.md'))) throw new Error('There is no architecture to draw yet. It is written in the Architect stage.');
  if (drawing.has(id) || explaining.has(id)) throw new Error('The pictures are already being drawn.');
  drawing.add(id);
  explaining.add(id); // the owner's decisions wait, as they do for an explanation
  try {
    await drawVisuals(project);
    return project;
  } finally {
    drawing.delete(id);
    explaining.delete(id);
  }
}

/** At the end: an honest account of how the project went, from the measured record. Never a reason for the project to fail. */
async function retrospective(project: Project): Promise<void> {
  if (project.retrospective) return;
  const b = breakdown(project);
  const facts = [
    `Time from start to finish: ${duration(b.elapsedSeconds)}. Of that: ${duration(b.agentSeconds)} with agents working, ${duration(b.ownerSeconds)} waiting for the owner, ${duration(b.blockedSeconds)} blocked until someone retried, ${duration(b.otherSeconds)} on the harness's own checks and housekeeping.`,
    `Agent runs: ${project.runs.length}, of which ${project.runs.filter((r) => r.status === 'error').length} ended in an error. Tokens counted: ${b.tokens}.`,
    `Tickets: ${project.tickets.length}. Attempts per ticket: ${project.tickets.map((t) => `${t.id} ${t.attempts}`).join(', ')}.`,
    b.costly.length ? `The most expensive tickets:\n${b.costly.map((t) => `- ${t.id} "${t.title}": ${duration(t.seconds)} of agent time, ${t.runs} runs${t.reasons.length ? `; ${t.reasons.join('; ')}` : ''}`).join('\n')}` : '',
    project.tickets.some((t) => t.diagnosis) ? `Tickets that got stuck and what was found:\n${project.tickets.filter((t) => t.diagnosis).map((t) => `- ${t.id}: cause ${t.diagnosis!.cause}. ${t.diagnosis!.explanation}`).join('\n')}` : 'No ticket got stuck badly enough to need a diagnosis.',
    `Times the team stopped for the owner: ${(project.waits ?? []).filter((w) => w.kind !== 'failed').length}. Times it was blocked: ${(project.waits ?? []).filter((w) => w.kind === 'failed').length}.`,
    project.ownerAnswers?.length ? `What the owner told the team during the build:\n${project.ownerAnswers.map((a) => `- (on ${a.ticketId}) asked: ${a.asked.replace(/\s+/g, ' ').slice(0, 200)} / answered: ${a.answer.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')}` : 'The owner was not asked anything during the build.',
    project.environment?.problems.length ? `Checks that could not run where developers worked: ${project.environment.problems.map((e) => e.command).join(', ')}.` : '',
    project.outcomes?.length ? `What the owner said would show the product is working. Report on each one in \`outcomes\`, in this order:\n${project.outcomes.map((x) => `- ${x.id} ${x.statement} Measured by: ${x.measure || 'not stated'}. ${x.examples.length ? `Covered by example(s) ${x.examples.join(', ')}: ${x.examples.map((e) => `${e} ${project.tickets.map((t) => t.exampleResults?.[e]?.state).find(Boolean) ?? 'not seen'}`).join(', ')}.` : 'No example covers it, so a test cannot prove it.'}`).join('\n')}` : '',
    project.lessons?.length ? `Lessons recorded on the way:\n${project.lessons.map((l) => `- ${l.text}`).join('\n')}` : '',
    `Specification version at the end: ${project.spec?.version ?? 1}${(project.spec?.version ?? 1) > 1 ? ' (it was changed after approval)' : ''}. Testing verdict: ${project.verification?.verdict ?? 'n/a'}. Security verdict: ${project.security?.verdict ?? 'n/a'}. Readiness: ${project.readiness?.verdict ?? 'n/a'}.`,
  ].filter(Boolean).join('\n\n');
  try {
    const out = await runAgentForJson(project, { role: 'advisor', task: 'retrospective', outputFile: '.harness/tmp/retrospective.json', vars: { facts } }, RetrospectiveSchema);
    project.retrospective = { outcomes: out.outcomes.length ? out.outcomes : undefined, summary: out.summary, wentWell: out.wentWell, stuck: out.stuck, unblockedBy: out.unblockedBy, nextTime: out.nextTime, at: new Date().toISOString() };
    for (const l of out.lessons) addLesson(project, l, 'the end-of-project review');
    const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n') || '- Nothing to report.';
    fs.writeFileSync(path.join(project.workspace, 'docs/retrospective.md'), `# How this project went\n\n${out.summary}\n\n${out.outcomes.length ? `## Against what success was said to mean\n\n${out.outcomes.map((x) => `- **${x.met === 'yes' ? 'Met' : x.met === 'no' ? 'Not met' : 'Not known'}:** ${x.statement} ${x.evidence}`).join('\n')}\n\n` : ''}## What went well\n\n${list(out.wentWell)}\n\n## Where it got stuck\n\n${out.stuck.map((x) => `- **${x.what}** Why: ${x.why}${x.cost ? ` Cost: ${x.cost}` : ''}`).join('\n') || '- Nowhere worth reporting.'}\n\n## What moved things on\n\n${list(out.unblockedBy)}\n\n## Next time\n\n${list(out.nextTime)}\n\n## The record\n\n${facts}\n`);
    await commitAll(project.workspace, 'docs: how the project went');
  } catch {
    // The project is finished either way.
  }
}

/**
 * A spot check of a ticket's tests. A few small deliberate faults are put into
 * the code the ticket added, one at a time. Any fault that no test notices is
 * handed to the developer, who must add or sharpen a test for it without
 * changing what the product does. Returns true if the tests were changed.
 */
async function weakTests(project: Project, ticket: Ticket, dir: string, vars: Record<string, string>): Promise<boolean> {
  try {
    const files = (await changedFilesFromMain(dir)).filter(isProductCode).filter((f) => fs.existsSync(path.join(dir, f))).slice(0, 12);
    const mutants = chooseMutants(files.map((file) => ({ file, text: fs.readFileSync(path.join(dir, file), 'utf8') })), 4);
    ticket.mutation = { tested: 0, unnoticed: [], at: new Date().toISOString() };
    if (mutants.length === 0) return false;
    const scratch = workDir(project.id, `mutants-${ticket.id}`);
    const first = await mutationRun(dir, 'HEAD', scratch, mutants);
    const brief = (m: Mutant) => ({ file: m.file, line: m.line, change: m.change });
    ticket.mutation = { tested: first.tested, unnoticed: first.survived.map(brief), at: new Date().toISOString() };
    persist(project);
    if (first.survived.length === 0) return false;
    const before = await shaOf(dir, 'HEAD');
    const problem = `The checks pass, but a spot check shows the tests would not notice if the code were wrong. Each of these small deliberate faults was put into the code, one at a time, and every test still passed:\n\n${first.survived.map((m) => `- \`${m.file}\` line ${m.line}: ${m.change}.\n  As written: \`${m.original.trim()}\`\n  With the fault: \`${m.mutated.trim()}\``).join('\n')}\n\nFor each one, add or sharpen a unit test so that it fails when the fault is present and passes with the code as it is. Do not change what the product does, and do not touch the acceptance tests. If a fault changes nothing a user or caller could ever observe, leave it and say so in your final message.`;
    await runAgent(project, { role: ticket.discipline, task: 'fix', ticket, cwd: dir, label: 'sharpen the tests', tier: 'balanced', vars: { ...vars, problem } });
    readEscalation(dir);
    await commitAll(dir, `${ticket.id}: sharper tests`);
    if ((await shaOf(dir, 'HEAD')) === before) return false;
    // Did it work? The same faults are tried again.
    const again = await mutationRun(dir, 'HEAD', scratch, first.survived);
    ticket.mutation = { tested: first.tested, unnoticed: again.survived.map(brief), strengthened: first.survived.length - again.survived.length - again.skipped, at: new Date().toISOString() };
    persist(project);
    return true;
  } catch {
    return false; // a spot check that cannot run is not a reason to hold the ticket up
  }
}

/**
 * A hard ticket was built twice. Check both builds; keep the one that passes, or,
 * when both do, the one the reviewer judges better. The loser is simply not used.
 */
async function chooseBuild(project: Project, ticket: Ticket, dir: string, rival: string, madeA: string, vars: Record<string, string>): Promise<void> {
  const [rivalSha, ...rest] = rival.split(' ');
  const madeB = rest.join(' ');
  try {
    const a = await verifyAt(project, dir);
    const b = await verifyCommit(project.workspace, rivalSha!, verifyDir(project.id));
    const take = async () => { await runProcess('git', ['reset', '--hard', rivalSha!], { cwd: dir, timeoutMs: 60_000 }); };
    if (b.ok && !a.ok) {
      await take();
      ticket.rival = { chosen: 'only B', why: 'Only the second builder\'s version passed the checks.', a: madeA, b: madeB };
    } else if (a.ok && !b.ok) {
      ticket.rival = { chosen: 'only A', why: 'Only the first builder\'s version passed the checks.', a: madeA, b: madeB };
    } else if (a.ok && b.ok) {
      const verdict = await runAgentForJson(project, { role: 'reviewer', task: 'compare', ticket, cwd: dir, outputFile: `.harness/tmp/compare-${ticket.id}.json`, vars: { ...vars, rivalSha: rivalSha! } }, CompareSchema);
      if (verdict.choice === 'B') await take();
      ticket.rival = { chosen: verdict.choice, why: verdict.forOwner || verdict.why, a: madeA, b: madeB };
    }
    // Neither passed: the first builder's version stays and is repaired in the ordinary way.
  } catch {
    // The comparison is a way to get a better build. Without it the first builder's version stands.
  }
  persist(project);
}

/** Have an independent agent find out what kind of problem is stopping a ticket. Returns nothing if it could not be asked. */
async function diagnose(project: Project, ticket: Ticket, dir: string, vars: Record<string, string>, problem: string, role: 'advisor' | 'reviewer' = 'advisor'): Promise<z.infer<typeof DiagnosisSchema> | undefined> {
  const failing = (ticket.checks ?? []).filter((c) => !c.ok);
  const history = [
    stuckReport(ticket),
    failing.length ? `End of the failing check's output (\`${failing[0]!.command}\`):\n\`\`\`\n${failing[0]!.output.slice(-3500)}\n\`\`\`` : '',
    problem ? `What the developer was last told:\n${problem.slice(0, 1500)}` : '',
  ].filter(Boolean).join('\n\n');
  try {
    return await runAgentForJson(project, { role, task: 'diagnose', ticket, cwd: dir, label: role === 'advisor' ? undefined : 'second opinion', outputFile: `.harness/tmp/diagnosis-${ticket.id}${role === 'advisor' ? '' : '-2'}.json`, vars: { ...vars, history } }, DiagnosisSchema);
  } catch {
    return undefined; // the diagnosis is a help, never a new way to fail
  }
}

/**
 * Before the first ticket: ask the owner, once, for everything only they can
 * supply, and find out whether the project's checks can run where developers
 * work. Returns true when the build has to wait for answers.
 */
async function prepareBuild(project: Project): Promise<boolean> {
  if (!project.preflight) {
    const tickets = project.tickets.map((t) => `- **${t.id} ${t.title}** (${t.discipline}): ${t.description.replace(/\s+/g, ' ').slice(0, 700)}`).join('\n');
    const known = (project.ownerAnswers ?? []).map((a) => `- ${a.answer.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n') || '(nothing yet)';
    let asked = 0;
    try {
      const out = await runAgentForJson(project, { role: dominantDiscipline(project), task: 'preflight', outputFile: '.harness/tmp/preflight.json', vars: { tickets, known } }, QuestionsSchema);
      let n = project.questions.length;
      project.questions.push(...out.questions.slice(0, 8).map((q) => ({ ...q, id: `q${++n}`, round: 1, stage: 'build' as const })));
      asked = Math.min(8, out.questions.length);
    } catch {
      // Not being able to ask up front only means questions may come up during the build, as before.
    }
    project.preflight = { asked };
    if (asked > 0) {
      project.status = 'awaiting_answers';
      persist(project);
      return true;
    }
  }
  if (!project.preflight.recorded) {
    // What the owner answered is binding for every developer from here on.
    for (const q of project.questions.filter((x) => x.stage === 'build' && x.answer !== undefined)) (project.ownerAnswers ??= []).push({ ticketId: 'the start of the build', asked: q.question, answer: q.answer! });
    project.preflight.recorded = true;
    persist(project);
  }
  if (!project.environment) {
    try {
      const out = await runAgentForJson(project, { role: dominantDiscipline(project), task: 'env_check', outputFile: '.harness/tmp/environment.json', vars: {} }, EnvCheckSchema);
      project.environment = { checkedAt: new Date().toISOString(), summary: out.summary, problems: out.problems };
    } catch {
      project.environment = { checkedAt: new Date().toISOString(), summary: 'The check of the working environment could not be completed.', problems: [] };
    }
    persist(project);
  }
  return false;
}

/** The approval a request from a developer (or from the diagnosis of a stuck ticket) is shown as. `who` names the one asking. */
function escalationGate(project: Project, ticket: Ticket, escalation: Escalation, who = `the ${ticket.discipline} developer`): Gate {
  return { stage: project.stage, ticketId: ticket.id, title: `Ticket ${ticket.id}: ${who} ${ESCALATION_TITLE[escalation.kind]}`, summary: escalation.kind === 'question'
          ? gateText(['What the developer needs from you', sentences(escalation.reason)], ['More from the developer', sentences(escalation.proposal)], ['What your answer does', ['It is passed to the developer word for word, and work on this ticket continues.', 'It is kept for every later ticket, so you are not asked twice.']])
          : gateText(
              ['What the developer is asking', sentences(escalation.proposal || 'The developer gave no proposal.')],
              ['Why', sentences(escalation.reason)],
              ['If you approve', [ESCALATION_EFFECT[escalation.kind], escalation.paths?.length ? `It also lets the developer change: ${escalation.paths.map((p) => `\`${p}\``).join(', ')}` : '', 'You can add a note for the developer.']],
              ['If you decline', ['You say how the team should proceed instead, and the developer continues within the existing limits.']],
            ), artifacts: [], reasons: ['Only the product owner may decide this, at every autonomy level.'], escalation };
}

/**
 * Build one ticket in its own working copy `dir`, on its own branch. Returns
 * when the ticket has passed its checks and review, or the developer has a
 * question for the owner. Throws if the ticket could not be completed.
 */
async function buildTicket(project: Project, ticket: Ticket, dir: string, baseSha: string, drafting = false): Promise<TicketOutcome> {
  const max = getSettings().maxFixAttempts;
  // Work done ahead of its turn (a draft, or tests written early) started from an older state. Bring in what has
  // been merged since. If the two do not fit, the developer's job is to reconcile them, not to start again.
  if (!drafting && (ticket.draft || ticket.testsAhead) && !ticket.draft?.merged) {
    await commitAll(dir, `${ticket.id}: work in progress`);
    const fits = await mergeMainInto(dir);
    if (ticket.draft) ticket.draft.merged = true;
    ticket.testsAhead = undefined;
    if (!fits) ticket.feedback = `${ticket.feedback ? `${ticket.feedback}\n\n` : ''}This ticket was drafted before the tickets it depends on were finished, and they ended up different from what the draft was built on. Your draft is on this branch. Bring it up to date with the main branch (run \`git merge main\` and resolve the conflicts, keeping what the merged tickets now do), change only what no longer fits, and make the checks pass.`;
  }
  const vars: Record<string, string> = ticketVars(ticket, project.examples, project.ownerAnswers, project);
  const twoPart = getSettings().twoPartReview !== false;
  vars.standardsNote = twoPart ? 'A second reviewer judges, separately, how the code is written: style, structure and the project\'s standards. Leave that to them.' : 'Check too that it follows `docs/architecture.md` and `docs/coding-standards.md`, uses other modules only through their interfaces, and tests behaviour through those interfaces.';

  // Acceptance tests come first and from a different agent than the developer,
  // so "done" is defined by someone who does not have to make it pass.
  await seedProtectedTests(project);
  if (!ticket.acceptanceWritten && ticket.examples.length > 0) await writeAcceptance(project, ticket, dir, vars, drafting ? 'draft' : undefined);

  // Resuming: if earlier work on this ticket is already committed and nobody
  // asked for changes, check that work first instead of paying a developer to redo it.
  await commitAll(dir, `${ticket.id}: work in progress`);
  let checkExisting = ticket.attempts > 0 && !ticket.feedback && (await hasDiffFromMain(dir));
  let problem = ticket.feedback;
  if (!problem && ticket.attempts > 0 && !checkExisting) problem = 'The previous attempt did not finish. Inspect the current state of the code and complete the ticket.';
  ticket.feedback = undefined;

  let accepted: Verified | undefined;
  let stalled = false;
  for (let tries = 0; tries < max && !accepted && !stalled; ) {
    const developerRan = !checkExisting;
    let outOfBounds = '';
    if (developerRan) {
      tries++;
      ticket.attempts++;
      if (problem) await writeHandoff(project, ticket, dir, problem);
      // The first attempt goes to the cheapest model the owner set for the tool, the next to the middle one, later ones to the strongest.
      const tier = ticket.attempts <= 1 ? 'fast' : ticket.attempts === 2 ? 'balanced' : 'strong';
      // A ticket the planner marked as hard is built twice the first time, by different models, and the better build is kept.
      const duel = !drafting && ticket.hard && ticket.attempts === 1 && !problem && ticket.kind !== 'refactor' && chainFor(ticket.discipline, project.demo, getSettings()).length > 1;
      const rivalDir = workDir(project.id, `rival-${ticket.id}`);
      const startRival = async (): Promise<string | undefined> => {
        try {
          const from = await shaOf(dir, 'HEAD');
          await checkoutClean(dir, from, rivalDir);
          const r = await runAgent(project, { role: ticket.discipline, task: 'implement', ticket, cwd: rivalDir, label: 'second builder', preferFallback: true, tier, vars: { ...vars, problem: '' } });
          readEscalation(rivalDir); // only the first builder may stop to ask
          await commitAll(rivalDir, `${ticket.id}: ${ticket.title} (second builder)`);
          const sha = await shaOf(rivalDir, 'HEAD');
          return sha === from ? undefined : `${sha} ${r.agent}${r.model ? ` ${r.model}` : ''}`;
        } catch {
          return undefined; // one builder is enough to carry on
        }
      };
      const together = getSettings().parallelAgents > 1;
      const rivalRun = duel && together ? startRival() : undefined;
      const run = await runAgent(project, { role: ticket.discipline, task: problem ? 'fix' : ticket.kind === 'refactor' ? 'refactor' : ticket.kind === 'polish' ? 'polish' : 'implement', ticket, cwd: dir, label: drafting ? 'draft' : undefined, tier, vars: { ...vars, problem: problem ?? '' } });
      const rival = duel ? await (rivalRun ?? startRival()) : undefined;

      const escalation = readEscalation(dir);
      if (escalation) {
        // Never offer the contract itself for approval this way: the specification and the QA engineer's tests change only through a specification change.
        escalation.paths = (escalation.paths ?? []).filter((p) => !SPEC_FILES.some((f) => p === f || p.startsWith(f) || f.startsWith(p)) && !(project.protectedTests ?? []).some((f) => p === f || f.startsWith(p)));
        await commitAll(dir, `${ticket.id}: work in progress`);
        return { reasons: [], sha: await shaOf(dir, 'HEAD'), escalation: escalationGate(project, ticket, escalation) };
      }
      await commitAll(dir, `${ticket.id}: ${ticket.title}`);
      if (rival) await chooseBuild(project, ticket, dir, rival, `${run.agent}${run.model ? ` ${run.model}` : ''}`, vars);
      if (duel) await removeClean(dir, rivalDir).catch(() => undefined);
      await tidy(project, ticket, dir);
      if (run.reverted?.length) outOfBounds = `\n\nNote: your changes to these files were undone because this ticket may not touch them: ${run.reverted.join(', ')}. If the ticket cannot be done without them, raise it with the product owner as described in your instructions.`;
    }
    checkExisting = false;

    let signature: string;
    const previous = ticket.attemptLog?.at(-1);
    const tree = await treeOf(dir, 'HEAD');
    const attempt: Attempt = { n: ticket.attempts, at: new Date().toISOString(), task: developerRan ? (problem ? 'repair' : 'first build') : 'resumed check', outcome: 'accepted', failed: [], error: '', tree, changed: previous ? await changedBetween(dir, previous.tree, tree) : await changedFilesFromMain(dir) };
    if (!(await hasDiffFromMain(dir))) {
      problem = `No changes were made to the code. Implement the ticket.${outOfBounds}`;
      signature = 'no-changes';
      Object.assign(attempt, { outcome: 'no_changes', error: 'Nothing was changed.' });
    } else {
      // Evidence is about one exact commit, checked out clean: not about the folder the developer worked in.
      const v = await verifyAt(project, dir);
      ticket.checks = v.results;
      ticket.exampleResults = exampleEvidence(v, ticket.examples);
      persist(project);
      if (!v.ok) {
        problem = describeFailures(v.results) + outOfBounds;
        signature = failureSignature(v.results.filter((c) => !c.ok).flatMap((c) => [c.name, c.output.slice(-2500)]));
        const failing = v.results.filter((c) => !c.ok);
        Object.assign(attempt, { outcome: 'checks_failed', failed: failing.map((c) => ({ name: c.name, command: c.command, exitCode: c.exitCode })), error: `Failed: ${failing.map((c) => c.name).join(', ')}. ${failureLines(failing[0]?.output ?? '', 2).join(' · ') || lastMeaningfulLine(failing[0]?.output ?? '')}` });
      } else if (!drafting && !ticket.mutation && ticket.kind !== 'refactor' && getSettings().mutationTesting !== false && (await weakTests(project, ticket, dir, vars))) {
        // The tests were strengthened. What is there now is checked from the top, without another developer attempt.
        checkExisting = true;
        continue;
      } else {
        // A draft that was reviewed and has not changed since is not reviewed again.
        const reviewed = !drafting && ticket.draft?.reviewedTree === tree && ticket.review?.verdict === 'approve';
        // The two reviewers of a sensitive ticket work at the same time, each in a copy of their own.
        const secondCopy = workDir(project.id, `review2-${ticket.id}`);
        const startSecond = () => checkoutClean(dir, shaAtReview, secondCopy).then(() => runAgentForJson(project, { role: 'security', task: 'review', label: 'second review', ticket, cwd: secondCopy, outputFile: `.harness/tmp/review2-${ticket.id}.json`, vars }, ReviewSchema)).finally(() => removeClean(dir, secondCopy).catch(() => undefined));
        const shaAtReview = await shaOf(dir, 'HEAD');
        const wantSecond = ticket.sensitive && !reviewed;
        const secondRun = wantSecond && getSettings().parallelAgents > 1 ? startSecond() : undefined;
        secondRun?.catch(() => undefined); // its failure is dealt with where it is awaited
        // The work is not checked by the company whose model made it, where the owner has given the reviewer another to use.
        const builder = [...project.runs].reverse().find((r) => r.ticketId === ticket.id && r.status === 'ok' && ['implement', 'fix', 'refactor'].includes(r.task));
        const madeBy = builder ? vendorOf({ agent: builder.agent, model: builder.model ?? '' }) : undefined;
        // Two questions, two reviewers: does it do what was asked, and is it written the way this project writes code?
        const standardsCopy = workDir(project.id, `standards-${ticket.id}`);
        const startStandards = (): Promise<StandardsReview | undefined> =>
          checkoutClean(dir, shaAtReview, standardsCopy)
            .then(() => runAgentForJson(project, { role: 'reviewer', task: 'review_standards', label: 'standards', ticket, cwd: standardsCopy, avoidVendor: madeBy, outputFile: `.harness/tmp/standards-${ticket.id}.json`, vars }, StandardsSchema))
            // A code smell is a judgement call and never holds a ticket back, whatever weight the reviewer gave it.
            .then((r) => ({ summary: r.summary, findings: r.findings.map((f) => (f.kind === 'smell' ? { ...f, severity: 'minor' as const } : f)) }))
            .catch(() => undefined) // the specification review alone still stands
            .finally(() => removeClean(dir, standardsCopy).catch(() => undefined));
        const wantStandards = twoPart && !reviewed;
        // Side by side only where that stays within the number of agents the owner allows at once.
        const standardsRun = wantStandards && agentsRunning() + 2 <= getSettings().parallelAgents ? startStandards() : undefined;
        if (!reviewed) ticket.review = await runAgentForJson(project, { role: 'reviewer', task: 'review', ticket, cwd: dir, avoidVendor: madeBy, outputFile: `.harness/tmp/review-${ticket.id}.json`, vars }, ReviewSchema);
        const reviewRun = [...project.runs].reverse().find((r) => r.ticketId === ticket.id && r.task === 'review' && r.role === 'reviewer');
        ticket.warnings = (ticket.warnings ?? []).filter((w) => !w.startsWith('This ticket was built and reviewed by'));
        if (!project.demo && madeBy && reviewRun && vendorOf({ agent: reviewRun.agent, model: reviewRun.model ?? '' }) === madeBy) ticket.warnings.push('This ticket was built and reviewed by models from the same company, so they may share blind spots. Give the Code reviewer role, or its fallback, a tool from another company under Agents & settings.');
        if (!ticket.review) throw new Error('The review is missing.');
        if (wantStandards) ticket.standards = await (standardsRun ?? startStandards());
        else if (!reviewed) ticket.standards = undefined;
        const asked = ticket.review.verdict === 'changes' ? ticket.review.findings.filter((f) => f.severity !== 'minor') : [];
        const unmet = (ticket.standards?.findings ?? []).filter((f) => f.severity === 'major').map((f) => ({ severity: 'major' as const, file: f.file, summary: `${f.summary}${f.rule ? ` (${f.rule})` : ''}` }));
        const serious = [...asked, ...unmet];
        const lines = (list: typeof serious) => list.map((f) => `- [${f.severity}] ${f.file ?? ''} ${f.summary}`).join('\n');
        if (serious.length > 0) {
          problem = [asked.length ? `The code reviewer requested changes:\n\n${lines(asked)}` : '', unmet.length ? `The standards reviewer found that the code does not follow this project's documented standards:\n\n${lines(unmet)}` : ''].filter(Boolean).join('\n\n');
          signature = failureSignature(['review', ...serious.map((f) => `${f.file ?? ''} ${f.summary}`).sort()]);
          Object.assign(attempt, { outcome: 'review_changes', error: `The reviewer asked for changes: ${serious.map((f) => f.summary).join('; ').slice(0, 300)}` });
        } else {
          // A sensitive ticket (login, permissions, payments, personal data) needs two reviewers to agree. The second
          // is the security auditor's role, which the owner can put on a different model, so the two do not share blind spots.
          const second = secondRun ? await secondRun : wantSecond ? await startSecond() : reviewed ? ticket.secondReview : undefined;
          ticket.secondReview = second;
          const objections = second?.verdict === 'changes' ? second.findings.filter((f) => f.severity !== 'minor') : [];
          if (objections.length > 0) {
            problem = `The first reviewer approved, but a second, independent reviewer requested changes. Both must agree on a sensitive ticket:\n\n${objections.map((f) => `- [${f.severity}] ${f.file ?? ''} ${f.summary}`).join('\n')}`;
            signature = failureSignature(['review2', ...objections.map((f) => `${f.file ?? ''} ${f.summary}`).sort()]);
            Object.assign(attempt, { outcome: 'review_changes', error: `The second reviewer asked for changes: ${objections.map((f) => f.summary).join('; ').slice(0, 300)}` });
          } else {
            accepted = v;
            if (drafting && ticket.draft) ticket.draft.reviewedTree = tree;
            (ticket.attemptLog ??= []).push(attempt);
            break;
          }
        }
      }
    }
    (ticket.attemptLog ??= []).push(attempt);
    // Stuck means: the same check fails with the same error, or the developer ran and the code did not
    // meaningfully change. More of the same will not help, so stop and put the blocker in front of the owner.
    if (developerRan && (signature === ticket.lastFailure || (previous !== undefined && previous.outcome !== 'accepted' && previous.tree === tree))) stalled = true;
    ticket.lastFailure = signature;
    persist(project);
  }

  if (!accepted) {
    // Before the owner is disturbed, an independent agent works out what kind of problem this is. Once per ticket.
    // A draft that does not work out is simply picked up again when its turn comes; nobody is asked about it.
    if (drafting) throw new Error(`The draft of ${ticket.id} did not pass yet.`);
    const found = ticket.diagnosis ? undefined : await diagnose(project, ticket, dir, vars, problem ?? '');
    if (found) {
      // Blaming the test or the specification sends a question to the owner. A second model is asked first; if it sees it differently, the developer gets both views instead.
      const second = (found.cause === 'test' || found.cause === 'specification') && getSettings().secondOpinions !== false ? await diagnose(project, ticket, dir, vars, problem ?? '', 'reviewer') : undefined;
      const disputed = second && second.cause !== found.cause ? `A second model judged the cause to be the ${second.cause}: ${second.explanation}` : undefined;
      if (disputed) Object.assign(found, { cause: 'product' as const, suggestion: `${found.suggestion}\n\nA second, independent agent disagreed with that diagnosis. ${disputed} Its suggestion: ${second!.suggestion}\n\nCheck both views against the evidence before changing anything.` });
      ticket.diagnosis = { cause: found.cause, explanation: found.explanation, evidence: found.evidence, reproduce: found.reproduce || undefined, considered: found.considered.length ? found.considered : undefined, suggestion: found.suggestion, disputed, at: new Date().toISOString() };
      addLesson(project, found.lesson, `what stopped ticket ${ticket.id}`);
      ticket.lastFailure = undefined;
      persist(project);
      const who = 'an independent check of this stuck ticket';
      // A wrong test or a wrong example is not the developer's to fix: it goes to the owner as one clear question.
      if (found.cause === 'test' && ticket.examples.length > 0) return { reasons: [], sha: await shaOf(dir, 'HEAD'), escalation: escalationGate(project, ticket, { kind: 'test_wrong', reason: found.explanation, proposal: found.suggestion }, who) };
      if (found.cause === 'specification') return { reasons: [], sha: await shaOf(dir, 'HEAD'), escalation: escalationGate(project, ticket, { kind: 'spec_change', reason: found.explanation, proposal: found.suggestion }, who) };
      // Anything the developer can act on gets one more go, with the diagnosis in hand.
      if (found.cause !== 'unknown') {
        ticket.feedback = `Your attempts at this ticket got stuck, so an independent agent examined why.\n\nKind of cause: ${found.cause}.\nWhat it found: ${found.explanation}\nEvidence: ${found.evidence}\n\nWhat to do now: ${found.suggestion}`;
        if (ticket.attemptLog?.length) ticket.attemptLog.at(-1)!.tree = '';
        return buildTicket(project, ticket, dir, baseSha);
      }
    }
    const diagnosed = ticket.diagnosis ? `\n\nAn independent check of the stuck ticket found (kind of cause: ${ticket.diagnosis.cause}):\n${ticket.diagnosis.explanation}\nSuggested next step: ${ticket.diagnosis.suggestion}` : '';
    ticket.status = 'blocked';
    throw new Error(
      stalled
        ? `Ticket ${ticket.id} is stuck: the last repair attempt failed in exactly the same way as the one before it, or changed nothing, so automatic attempts were stopped early.\n\n${stuckReport(ticket)}\n\nThe problem:\n\n${(problem ?? '').slice(0, 1200)}${diagnosed}`
        : `Ticket ${ticket.id} was not accepted after ${max} attempts.\n\n${stuckReport(ticket)}\n\nLast problem:\n\n${(problem ?? '').slice(0, 1200)}${diagnosed}`,
    );
  }

  ticket.lastFailure = undefined;
  ticket.evidence = { baseSha, candidateSha: accepted.sha, verifiedAt: new Date().toISOString(), diffStat: await diffStatFromMain(dir) };
  // For something a person will see: pictures of the real product, so the owner approves what they can look at.
  if (ticket.discipline === 'frontend') {
    const shots = await captureScreens(dir, 'HEAD', workDir(project.id, `screens-${ticket.id}`), screensDir(project.id, ticket.id));
    ticket.screens = shots.files.length ? shots.files : undefined;
    ticket.warnings = (ticket.warnings ?? []).filter((w) => !w.startsWith('Pictures of the product'));
    if (shots.problem) ticket.warnings.push(`Pictures of the product could not be taken for this ticket. ${shots.problem}`);
  }
  rememberVerified(project, accepted.tree);
  const unseen = ticket.examples.filter((id) => ticket.exampleResults?.[id]?.state !== 'passed');
  ticket.warnings = (ticket.warnings ?? []).filter((w) => !w.startsWith('No passing acceptance test could be matched'));
  if (unseen.length) ticket.warnings.push(`No passing acceptance test could be matched to ${unseen.join(', ')} in the test output. The acceptance command passed as a whole, but there is no line showing these examples were exercised. Check that their tests exist and are named with the example id.`);

  // Hard stops: these need the product owner whatever the autonomy level.
  const reasons: string[] = [];
  if (ticket.sensitive) reasons.push('This ticket touches a sensitive area (login, permissions, payments or personal data).');
  const manifests = (await changedFilesFromMain(dir)).filter((f) => MANIFESTS.has(path.basename(f)));
  if (manifests.length) reasons.push(`This ticket changed a dependency file: ${manifests.join(', ')}. Check that nothing was added that you did not agree to.`);
  return { reasons, sha: accepted.sha };
}

/**
 * Merge a ticket, but only on evidence that still applies. If the ticket's
 * branch or the main branch moved since the checks ran (which is the normal
 * case for every ticket of a wave after the first), that result is about
 * something else: bring the branch up to date and check again first.
 */
async function mergeTicket(project: Project, ticket: Ticket): Promise<void> {
  const ws = project.workspace;
  const branch = branchOf(ticket);
  const dir = ticketDir(project, ticket);
  const [head, main] = [await shaOf(ws, branch), await shaOf(ws, 'main')];
  if (!ticket.evidence || head !== ticket.evidence.candidateSha || main !== ticket.evidence.baseSha) {
    await branchWorkspace(ws, branch, dir);
    if (main !== ticket.evidence?.baseSha && !(await mergeMainInto(dir))) {
      ticket.evidence = undefined;
      ticket.status = 'todo';
      ticket.feedback = 'While this ticket was being built, another ticket that was merged first changed the same lines. Your work is still on this branch. Bring it up to date with the main branch (run `git merge main`, resolve the conflicts keeping both tickets\' behaviour) and make the checks pass again.';
      return;
    }
    const v = await verifyAt(project, dir);
    ticket.checks = v.results;
    ticket.exampleResults = exampleEvidence(v, ticket.examples);
    if (!v.ok) {
      ticket.evidence = undefined;
      ticket.status = 'todo';
      ticket.feedback = `Since this ticket was checked, the code or the main branch changed, and the checks no longer pass:\n\n${describeFailures(v.results)}`;
      return;
    }
    ticket.evidence = { baseSha: main, candidateSha: v.sha, verifiedAt: new Date().toISOString() };
    rememberVerified(project, v.tree);
  }
  await checkoutMain(ws);
  const mergeId = `merge-${ticket.id}-${Date.now().toString(36)}`;
  journal(project.id, { id: mergeId, phase: 'intent', action: 'merge', ticket: ticket.id, branch, candidate: ticket.evidence.candidateSha });
  await mergeIntoMain(ws, branch, `Merge ${ticket.id}: ${ticket.title}`);
  ticket.status = 'done';
  persist(project);
  journal(project.id, { id: mergeId, phase: 'result', action: 'merge', ticket: ticket.id });
  captureEval(project, ticket, ticket.testsSha); // finished work becomes a repeatable test of the developer agent
  await removeClean(ws, dir); // the branch stays; only the working copy goes
}

// ---------- improving the structure without changing the behaviour ----------

/** Turn the chosen candidates into tickets; everything else is recorded as not selected. */
function chooseRefactors(project: Project, ids: string[]): void {
  const r = project.refactoring!;
  const chosen = new Set(ids.slice(0, MAX_REFACTORS));
  for (const c of r.candidates) {
    c.status = chosen.has(c.id) ? 'selected' : 'not_selected';
    if (c.status !== 'selected') continue;
    project.tickets.push({
      id: c.id,
      kind: 'refactor',
      title: c.title,
      description: `This is a refactoring. The behaviour of the product must stay exactly as it is.\n\nWhat is awkward today: ${c.problem}\n\nThe change: ${c.change}\n\nWhat it makes easier: ${c.benefit}`,
      acceptance: [],
      dependsOn: [],
      module: 'Code improvements',
      examples: [],
      allowedPaths: c.allowedPaths,
      sensitive: false,
      discipline: c.discipline,
      status: 'todo',
      attempts: 0,
    });
  }
  r.decided = true;
}

// ---------- the owner's own list, for while the team builds ----------

const SideSchema = z.object({
  items: z.array(z.object({ kind: z.enum(SIDE_KINDS), title: z.string().min(1).max(120), ask: z.string().min(1).max(500), why: z.string().max(400).default(''), placeholder: z.string().max(300).default(''), where: z.string().max(1200).default(''), suggestible: z.boolean().default(false) })).max(8).default([]),
});
const HEX = /^#[0-9a-fA-F]{6}$/;
const SuggestSchema = z.object({
  suggestions: z.array(z.object({
    value: z.string().min(1).max(1200),
    note: z.string().max(300).default(''),
    swatches: z.array(z.string()).max(6).optional().transform((list) => { const ok = (list ?? []).filter((c) => HEX.test(c)); return ok.length >= 2 ? ok : undefined; }),
    // A drawing is only ever shown as a picture, never placed in the page as markup, and anything that is not a small plain drawing is dropped.
    svg: z.string().max(4000).optional().transform((v) => (v && /^\s*<svg[\s>]/i.test(v) && /<\/svg>\s*$/i.test(v) && !/<script|<foreignObject|<image|<use|\son\w+\s*=|href\s*=|url\(|<!ENTITY|<iframe/i.test(v) ? v.trim() : undefined)),
  })).max(6).default([]),
});

/** Once, when building begins: work out what only the owner can decide or prepare meanwhile. It never holds the build up; if the list cannot be made there simply is none. */
async function sideList(project: Project): Promise<void> {
  if (project.side || getSettings().sideTasks === false) return;
  try {
    const out = await runAgentForJson(project, { role: 'ux_designer', task: 'side_tasks', outputFile: '.harness/tmp/side.json', vars: { keys: sideKeysNote(project) } }, SideSchema);
    project.side = { at: new Date().toISOString(), items: out.items.map((x, i) => ({ id: `S${i + 1}`, kind: x.kind, title: x.title, ask: x.ask, why: x.why || undefined, placeholder: x.placeholder || undefined, where: x.where || undefined, suggestible: x.suggestible && x.kind !== 'prepare', status: 'open' as const })) };
  } catch {
    project.side = { at: new Date().toISOString(), items: [] };
  }
  persist(project);
}

const decision = (x: SideItem) => `${x.title}: ${x.answer}${x.swatches?.length ? ` (colours, in the order background, text, main accent, second accent: ${x.swatches.join(', ')})` : ''}${x.svg ? `\nThe drawing the owner chose, as SVG:\n${x.svg}` : ''}`;

/** The owner answers an item of their list, or sets it aside. The answer reaches the team at once; how it reaches the product depends on how far the build is. */
export function answerSide(id: string, itemId: string, input: { answer?: string; pick?: number; skip?: boolean }): Project {
  const project = mustLoad(id);
  const item = project.side?.items.find((x) => x.id === itemId);
  if (!project.side || !item) throw new Error('That item is not on the list.');
  if (input.skip) {
    Object.assign(item, { status: 'skipped', answer: undefined, svg: undefined, swatches: undefined });
    persist(project);
    return project;
  }
  const picked = input.pick !== undefined ? item.suggestions?.[input.pick] : undefined;
  const answer = (input.answer ?? picked?.value ?? '').trim();
  if (!answer) throw new Error('Type an answer or pick a suggestion first.');
  if (item.kind === 'prepare' && /(sk|pk)-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN/.test(answer)) throw new Error('That looks like a key or password. Do not put it here: set it where the steps say, and answer "done".');
  Object.assign(item, { status: 'answered', answer: answer.slice(0, 2000), svg: picked?.svg, swatches: picked?.swatches, answeredAt: new Date().toISOString() });
  // Every developer who starts after this is told, as with anything else the owner says.
  project.ownerAnswers = [...(project.ownerAnswers ?? []).filter((a) => a.ticketId !== `side:${item.id}`), { ticketId: `side:${item.id}`, asked: item.ask, answer: decision(item) }];
  if (item.kind !== 'prepare') {
    const polish = project.side.polish ? project.tickets.find((t) => t.id === project.side!.polish) : undefined;
    if (polish && polish.status !== 'todo') {
      // Too late for this version: the decisions were already put in. It becomes a request for the next one.
      const n = Math.max(0, ...(project.requests ?? []).map((r) => Number(r.id.slice(1)) || 0)) + 1;
      (project.requests ??= []).push({ id: `C${n}`, kind: 'new', text: `Use my decision in the product. ${decision(item)}`, addedAt: new Date().toISOString(), status: 'waiting' });
      item.appliedBy = `C${n}`;
      startNextRequest(project);
    } else {
      item.appliedBy = undefined; // the ticket that applies the decisions is written when building ends, from whatever is decided by then
      if (polish) polish.description = polishText(project);
    }
  }
  persist(project);
  if (project.status === 'idle') kick(id);
  return project;
}

const polishText = (project: Project) =>
  `What the product owner decided:\n\n${(project.side?.items ?? []).filter((x) => x.status === 'answered' && x.kind !== 'prepare').map((x) => `- ${decision(x)}${x.placeholder ? `\n  Until now the team used: ${x.placeholder}` : ''}`).join('\n')}`;

/**
 * When every ticket is built: if the owner decided anything meanwhile, plan one
 * small ticket that puts those decisions in place of the placeholders. Returns
 * true if it planned one, so that building goes on with it.
 */
function planPolish(project: Project): boolean {
  const side = project.side;
  if (!side || side.polish) return false;
  const decided = side.items.filter((x) => x.status === 'answered' && x.kind !== 'prepare');
  if (decided.length === 0) return false;
  const id = `T${Math.max(0, ...project.tickets.map((t) => ticketNumber(t.id))) + 1}`;
  const paths = [...new Set(project.tickets.filter((t) => t.kind !== 'refactor').flatMap((t) => t.allowedPaths))].slice(0, 30);
  project.tickets.push({ id, kind: 'polish', title: 'Put your decisions into the product', description: polishText(project), acceptance: [], dependsOn: [], examples: [], allowedPaths: paths, sensitive: false, discipline: project.tickets.some((t) => t.discipline === 'frontend') ? 'frontend' : dominantDiscipline(project), status: 'todo', attempts: 0, request: activeRequest(project)?.id });
  side.polish = id;
  for (const x of decided) x.appliedBy = id;
  persist(project);
  return true;
}

const suggesting = new Map<string, Promise<void>>();
/** Resolves when the suggestions asked for have arrived (used by tests). */
export const whenSuggested = (id: string): Promise<void> => suggesting.get(id) ?? Promise.resolve();

/** The owner asks for choices on one item. An agent prepares them in a copy of its own, beside whatever the team is doing. */
export function suggestSide(id: string, itemId: string): Project {
  const project = mustLoad(id);
  const item = project.side?.items.find((x) => x.id === itemId);
  if (!item) throw new Error('That item is not on the list.');
  if (!item.suggestible) throw new Error('This one is for you to prepare; there is nothing an agent can suggest.');
  if (suggesting.has(id)) throw new Error('Suggestions are still being prepared for another item. Try again in a moment.');
  item.suggesting = true;
  persist(project);
  const dir = workDir(project.id, 'suggest');
  const work = (async () => {
    let found: SideItem['suggestions'];
    try {
      await checkoutClean(project.workspace, await shaOf(project.workspace, 'main'), dir);
      const known = (project.side?.items ?? []).filter((x) => x.status === 'answered' && x.id !== itemId).map((x) => `- ${x.title}: ${x.answer}`).join('\n');
      const out = await runAgentForJson(project, { role: 'ux_designer', task: 'side_suggest', cwd: dir, label: item.title.toLowerCase(), outputFile: `.harness/tmp/suggest-${itemId}.json`, vars: { title: item.title, ask: item.ask, kind: `${item.kind}${item.kind === 'look' ? (/logo|icon/i.test(item.title) ? ', logo or icon' : ', colours') : ''}`, known: known ? `What the owner has already decided, which your suggestions should fit:\n${known}` : '' } }, SuggestSchema);
      found = out.suggestions.map((x) => ({ value: x.value, note: x.note || undefined, swatches: x.swatches, svg: x.svg }));
    } catch {
      found = undefined;
    } finally {
      await removeClean(project.workspace, dir).catch(() => undefined);
      // The team may have moved on meanwhile: the result goes onto the project as it is now.
      const now = mustLoad(id);
      const target = now.side?.items.find((x) => x.id === itemId);
      if (target) Object.assign(target, { suggesting: undefined, suggestions: found ?? target.suggestions });
      if (now !== project) for (const r of project.runs) if (!now.runs.some((x) => x.id === r.id)) now.runs.push(r);
      persist(now);
      suggesting.delete(id);
    }
  })();
  suggesting.set(id, work);
  return project;
}

// ---------- the real thing, when the owner asks ----------

const realRuns = new Map<string, Promise<void>>();
/** Resolves when what the owner asked for on the real thing has finished (used by tests). */
export const whenRealDone = (id: string): Promise<void> => realRuns.get(id) ?? Promise.resolve();

const BUILT: StageId[] = ['improve', 'verify', 'security', 'document', 'done'];

/**
 * The owner asks for one of the real-thing steps now: make the list of what
 * the product depends on outside this computer, go and look at those places,
 * or try the finished product on them. It runs in a copy of its own, beside
 * whatever the team is doing, and never changes the project's files itself.
 */
export function runReal(id: string, kind: 'list' | 'look' | 'live'): Project {
  if (realRuns.has(id)) throw new Error('One of these is already running for this project. Wait for it to finish.');
  const project = hold(id);
  try {
    if (!fs.existsSync(path.join(project.workspace, 'docs/architecture.md'))) throw new Error('There is no architecture yet. This becomes possible once the architect has designed the product.');
    if (kind === 'live' && !BUILT.includes(project.stage)) throw new Error('There is no finished product to try yet. This becomes possible once the team has built every ticket.');
    if (kind === 'live' && live.has(id) && project.stage === 'verify') throw new Error('The team is testing right now, and tries the product on the real thing as part of that. Wait for the test report.');
    if (kind !== 'list' && !project.real?.places.some((p) => p.check)) throw new Error('There is no real place to go to. Add one, or tick one of those listed.');
  } catch (err) {
    release(id);
    throw err;
  }
  project.real = { ...(project.real ?? { at: new Date().toISOString(), listed: false, places: [], keys: [] }), running: kind, failed: undefined };
  persist(project);
  const dir = workDir(project.id, `real-${kind}`);
  const work = (async () => {
    let failed: string | undefined;
    try {
      await checkoutClean(project.workspace, await shaOf(project.workspace, 'main'), dir);
      if (kind === 'list') await listOutside(project, { asked: true, cwd: dir });
      else if (kind === 'look') await firstLook(project, { again: true, cwd: dir });
      else await liveNow(project, dir);
    } catch (err) {
      failed = (err instanceof Error ? err.message : String(err)).slice(0, 600);
    } finally {
      await removeClean(project.workspace, dir).catch(() => undefined);
      if (project.real) Object.assign(project.real, { running: undefined, failed });
      persist(project);
      release(id);
      realRuns.delete(id);
    }
  })();
  realRuns.set(id, work);
  return project;
}

/** The owner ticks a real place, adds one the team did not list, or takes their own one away. */
export function changeReal(id: string, edit: RealEdit): Project {
  const project = mustLoad(id);
  editReal(project, edit);
  persist(project);
  return project;
}

/** The owner stores a key for an outside service, or takes one away. The key itself goes into the project's locked file; the project only remembers its name. */
export function storeKey(id: string, name: string, value: string | undefined): Project {
  const project = mustLoad(id);
  if (value === undefined) removeKey(project.id, name);
  else {
    setKey(project.id, name, value);
    rememberKey(project, name);
  }
  persist(project);
  return project;
}

// ---------- what exists on the market ----------

const short = (max: number) => z.string().max(max).default('');
const link = z.string().max(500).optional().transform((u) => (u && /^https?:\/\/[^\s]+$/.test(u) ? u : undefined));
const researched = { checked: z.boolean().default(false), note: short(800) };
const ProductsSchema = z.object({
  ...researched,
  products: z.array(z.object({ name: z.string().min(1).max(120), url: link, what: short(400), who: short(300), pricing: short(400), strengths: z.array(z.string().max(300)).max(4).default([]), weaknesses: z.array(z.string().max(300)).max(4).default([]) })).max(5).default([]),
  features: z.array(z.object({ name: z.string().min(1).max(120), what: short(400), prevalence: z.enum(['standard', 'common', 'rare']).catch('common'), products: z.array(z.string().max(120)).max(8).default([]), suggested: z.enum(IDEA_DECISIONS).catch('later'), why: short(400) })).max(24).default([]),
  differ: short(900),
  pricing: short(600),
});
const OpenSourceSchema = z.object({ ...researched, reusable: z.array(z.object({ name: z.string().min(1).max(160), url: link, does: short(400), licence: short(120), maintained: short(300), caution: short(400) })).max(6).default([]) });
const PracticeSchema = z.object({
  ...researched,
  complaints: z.array(z.object({ text: z.string().min(1).max(500), about: short(160), source: link, decision: short(400) })).max(8).default([]),
  practices: z.array(z.object({ text: z.string().min(1).max(500), source: link, decision: short(400) })).max(6).default([]),
});

/**
 * Look at the market once the owner has answered the first questions, and put
 * the features found in front of them to sort. Three researchers work apart:
 * similar products, open-source projects to build on, and what users complain
 * about. It is help, never a gate on the project: whatever a researcher cannot
 * produce is simply absent. Returns true if the project now waits for the owner.
 */
async function marketStep(project: Project): Promise<boolean> {
  const settings = getSettings();
  const answered = project.questions.filter((q) => q.stage === 'discover');
  if (settings.marketResearch === false || project.skipMarket || answered.length === 0 || answered.some((q) => q.answer === undefined)) return false;
  if (!project.market) {
    const ws = project.workspace;
    const sha = await shaOf(ws, 'HEAD');
    const vars = { answers: answersText(project, 'discover') + (project.marketNote ? `\n\nAn earlier round of this research was sent back by the product owner, who said:\n\n> ${project.marketNote.replace(/\n/g, '\n> ')}` : '') };
    const inCopy = async <T,>(name: string, task: 'market_products' | 'market_opensource' | 'market_practice', schema: z.ZodType<T>): Promise<T | undefined> => {
      const dir = workDir(project.id, name);
      try {
        await checkoutClean(ws, sha, dir);
        return await runAgentForJson(project, { role: 'analyst', task, cwd: dir, label: { market_products: 'similar products', market_opensource: 'open-source projects', market_practice: 'complaints and good practice' }[task], outputFile: `.harness/tmp/${task}.json`, vars }, schema);
      } catch {
        return undefined;
      } finally {
        await removeClean(ws, dir).catch(() => undefined);
      }
    };
    const jobs = [() => inCopy('market-products', 'market_products', ProductsSchema), () => inCopy('market-opensource', 'market_opensource', OpenSourceSchema), () => inCopy('market-practice', 'market_practice', PracticeSchema)] as const;
    const [products, open, practice] = settings.parallelAgents > 1 ? await Promise.all([jobs[0](), jobs[1](), jobs[2]()]) : [await jobs[0](), await jobs[1](), await jobs[2]()];
    const came = [products, open, practice].filter((x) => x !== undefined);
    const names = new Set((products?.products ?? []).map((p) => p.name));
    project.market = {
      at: new Date().toISOString(),
      // Verified only if every researcher that answered says it read its sources.
      checked: came.length > 0 && came.every((x) => x.checked),
      notes: came.map((x) => x.note).filter(Boolean),
      products: (products?.products ?? []).map((p) => ({ ...p, who: p.who || undefined, pricing: p.pricing || undefined })),
      features: (products?.features ?? []).map((f, i) => ({ ...f, id: `F${i + 1}`, products: f.products.filter((p) => names.has(p)), why: f.why || undefined })),
      differ: products?.differ || undefined,
      pricing: products?.pricing || undefined,
      complaints: practice?.complaints ?? [],
      practices: practice?.practices ?? [],
      reusable: open?.reusable ?? [],
      decided: false,
    };
    project.marketNote = undefined;
    if (project.market.features.length === 0) {
      project.market.decided = true; // nothing to sort; whatever else was found still informs the questions
      writeMarketDoc(project);
      await commitAll(ws, 'docs: the market');
    }
    persist(project);
  }
  const m = project.market;
  if (m.decided) return false;
  project.gate = { stage: 'discover', market: true, title: 'What similar products do: choose what yours should', summary: gateText(
    ['What this is', [`Before the specification is written, three researchers looked at what already exists: ${plural(m.products.length, 'similar product')}, ${plural(m.reusable.length, 'open-source project')} the team could build on, and ${plural(m.complaints.length, 'thing')} users of such products complain about.`, m.checked ? 'They read the products\' own pages; each entry has its address.' : '**Nothing here was checked against current sources**, because a researcher had no internet access. Treat it as the agents\' memory, which may be out of date or wrong.']],
    ['What to do', [`Read the cards: each similar product, with what it does well and where it falls short. Tick any weakness yours should do better.`, `Then the map of ${plural(m.features.length, 'feature')}: for each, choose "Build now", "Later" or "Leave out". A suggestion is marked on each row; change any you disagree with.`, 'Add features of your own that nobody else has, in the box under the map.', 'A small first version that works beats a large one that might: "Later" is a good answer.']],
    ['Where your idea differs', m.differ ? sentences(m.differ).slice(0, 3) : []],
    ['What your choices do', ['The analyst\'s next questions go into the detail of what you chose to build now, and leave the rest alone.', 'After those questions you are shown, in a few sentences, what the analyst understood your vision to be, to confirm or correct.', 'Nothing is built because another product has it. Only what you choose here, and later approve as examples, is built.']],
  ), artifacts: [] };
  project.status = 'awaiting_approval';
  return true;
}

const VisionSchema = z.object({ vision: z.string().min(20).max(1600) });

/**
 * After the interview and before the brief: say back to the owner, in a few
 * sentences, what was understood, and have them confirm or correct it. Their
 * confirmed wording then governs the brief. Returns true if the project now
 * waits for the owner.
 */
async function visionStep(project: Project): Promise<boolean> {
  if (getSettings().confirmVision === false || project.vision?.confirmed) return false;
  if (!project.vision?.draft) {
    try {
      const said = project.vision?.note ? `\n\nYou said this back to them once already, and they answered: "${project.vision.note}". Correct your understanding accordingly.` : '';
      const out = await runAgentForJson(project, { role: 'analyst', task: 'vision', outputFile: '.harness/tmp/vision.json', vars: { answers: answersText(project, 'discover') + said, market: marketBlock(project) } }, VisionSchema);
      project.vision = { draft: out.vision.trim(), confirmed: false };
    } catch {
      project.vision = { draft: '', confirmed: true }; // it could not be written; the brief is still put in front of the owner
      return false;
    }
    persist(project);
  }
  project.gate = { stage: 'discover', vision: true, title: 'Did I understand your vision correctly?', summary: gateText(
    ['What this is', ['Before the brief is written, the analyst says back to you what it understood from your answers and your choices.', 'A misunderstanding caught here costs one sentence. Caught after building, it costs days.']],
    ['What to do', ['Read the text below. Change any word that is not right: it is yours to edit.', 'Then confirm. If it is far off, choose "Request changes" and say what was misunderstood.']],
    ['What your confirmation does', ['Your wording governs the brief and everything built from it.']],
  ), artifacts: [] };
  project.status = 'awaiting_approval';
  return true;
}

/** The research and the owner's sorting, as text for the analyst's next questions and the brief. */
function marketBlock(project: Project): string {
  const m = project.market;
  if (!m || (m.products.length === 0 && m.complaints.length === 0 && m.practices.length === 0 && m.reusable.length === 0)) return '';
  const of = (d: string) => m.features.filter((f) => (f.decision ?? f.suggested) === d);
  const line = (f: Market['features'][number]) => (f.prevalence === 'own' ? `- ${f.name} (the owner's own idea; no similar product has it, so ask what exactly it should do)` : `- ${f.name}: ${f.what} (${f.prevalence} among similar products)`);
  return [
    '## What the market research found',
    m.checked ? 'Researchers read the sources themselves.' : 'NOT VERIFIED: the researchers had no internet access, so this is from memory. Do not present any of it to the product owner as fact.',
    m.products.length ? `Similar products:\n${m.products.map((p) => `- ${p.name}: ${p.what}${p.who ? ` For: ${p.who}.` : ''}${p.pricing ? ` Charges: ${p.pricing}` : ''}${p.strengths.length ? `\n  Does well: ${p.strengths.join('; ')}` : ''}${p.weaknesses.length ? `\n  Falls short: ${p.weaknesses.join('; ')}` : ''}`).join('\n')}` : '',
    m.better?.length ? `The product owner said theirs must do these BETTER than the product named. Treat each as a requirement and ask what "better" means where it is not obvious:\n${m.better.map((b) => `- ${b.text} (${b.product})`).join('\n')}` : '',
    of('now').length ? `Features the product owner chose FOR THE FIRST VERSION:\n${of('now').map(line).join('\n')}` : '',
    of('later').length ? `Features the product owner put off for LATER (not in the first version):\n${of('later').map(line).join('\n')}` : '',
    of('no').length ? `Features the product owner REFUSED (do not raise them again):\n${of('no').map(line).join('\n')}` : '',
    m.differ ? `Where this idea differs: ${m.differ}` : '',
    m.pricing ? `How such products usually charge: ${m.pricing}` : '',
    m.complaints.length ? `What users of similar products complain about:\n${m.complaints.map((c) => `- ${c.text}${c.about ? ` (${c.about})` : ''}${c.decision ? ` Decision it raises: ${c.decision}` : ''}`).join('\n')}` : '',
    m.practices.length ? `Good practice for products like this:\n${m.practices.map((c) => `- ${c.text}${c.decision ? ` Decision it raises: ${c.decision}` : ''}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

/** The readable record of the research, generated from what is stored so the two cannot drift apart. */
function writeMarketDoc(project: Project): void {
  const m = project.market;
  if (!m) return;
  const src = (u?: string) => (u ? ` ([source](${u}))` : '');
  const words = { now: 'Build now', later: 'Later', no: 'Leave out' };
  const text = [
    `# The market for ${project.name}`,
    `Researched ${m.at.slice(0, 10)}. ${m.checked ? 'The researchers read each source themselves.' : '**Not checked against current sources: no internet access was available. Everything below is from the agents\' memory and may be out of date or wrong.**'}`,
    m.notes.length ? `Notes from the researchers:\n${m.notes.map((n) => `- ${n}`).join('\n')}` : '',
    m.differ ? `## Where this product differs\n\n${m.differ}` : '',
    m.products.length ? `## Similar products\n\n${m.products.map((p) => [`### ${p.name}${src(p.url)}`, `${p.what}${p.who ? ` For: ${p.who}.` : ''}${p.pricing ? ` Charges: ${p.pricing}` : ''}`, p.strengths.length ? `**Does well**\n${p.strengths.map((x) => `- ${x}`).join('\n')}` : '', p.weaknesses.length ? `**Falls short**\n${p.weaknesses.map((x) => `- ${x}`).join('\n')}` : ''].filter(Boolean).join('\n\n')).join('\n\n')}` : '',
    m.better?.length ? `## What this product must do better\n\n${m.better.map((b) => `- ${b.text} (${b.product})`).join('\n')}` : '',
    m.pricing ? `## How such products charge\n\n${m.pricing}` : '',
    m.features.length ? `## Features, and what the product owner decided\n\n| Feature | What it is | How common | Which products | Decision |\n|---|---|---|---|---|\n${m.features.map((f) => `| ${cell(f.name)} | ${cell(f.what)} | ${f.prevalence === 'own' ? 'your own idea' : f.prevalence} | ${cell(f.products.join(', ') || (f.prevalence === 'own' ? 'none' : 'not recorded'))} | ${words[f.decision ?? f.suggested]} |`).join('\n')}` : '',
    m.complaints.length ? `## What users complain about\n\n${m.complaints.map((c) => `- ${c.text}${c.about ? ` (${c.about})` : ''}${src(c.source)}`).join('\n')}` : '',
    m.practices.length ? `## Good practice\n\n${m.practices.map((c) => `- ${c.text}${src(c.source)}`).join('\n')}` : '',
    m.reusable.length ? `## Open-source projects the team could build on\n\n${m.reusable.map((r) => `- **${r.name}**${src(r.url)}: ${r.does} Licence: ${r.licence || 'not found'}. ${r.maintained ?? ''}${r.caution ? ` Caution: ${r.caution}` : ''}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
  fs.mkdirSync(path.join(project.workspace, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(project.workspace, 'docs/market.md'), `${text}\n`);
}

// ---------- requests on a finished product ----------

const TriageSchema = z.object({ size: z.enum(['small', 'large']).catch('large'), summary: z.string().max(600).default(''), questions: QuestionsSchema.shape.questions.default([]) });

const activeRequest = (project: Project) => project.requests?.find((r) => r.status === 'active');

/** If the product is finished and a request is waiting, begin it. Returns true if one was started. */
function startNextRequest(project: Project): boolean {
  if (project.status !== 'done' || activeRequest(project)) return false;
  const next = project.requests?.find((r) => r.status === 'waiting');
  if (!next) return false;
  Object.assign(next, { status: 'active', phase: 'triage', startedAt: new Date().toISOString() });
  project.stage = 'plan';
  project.status = 'idle';
  return true;
}

/** The owner asks for something of a product that exists. It joins the list; if nothing is being built, work on it begins. */
export function addRequest(id: string, kind: ChangeRequest['kind'], text: string): Project {
  const project = mustLoad(id);
  if (!project.spec) throw new Error('A request can be added once the specification is approved. Until then, say what you want in the interview or when you approve a stage.');
  const said = text.trim();
  if (said.length < 10) throw new Error('Please describe what you want in a sentence or two.');
  const n = Math.max(0, ...(project.requests ?? []).map((r) => Number(r.id.slice(1)) || 0)) + 1;
  (project.requests ??= []).push({ id: `C${n}`, kind, text: said.slice(0, 6000), addedAt: new Date().toISOString(), status: 'waiting' });
  const started = startNextRequest(project);
  persist(project);
  if (started) kick(id);
  return project;
}

/** Take a request that has not been started out of the list, or move it up or down. */
export function editRequest(id: string, requestId: string, action: 'remove' | 'up' | 'down'): Project {
  const project = mustLoad(id);
  const list = project.requests ?? [];
  const at = list.findIndex((r) => r.id === requestId);
  if (at < 0 || list[at]!.status !== 'waiting') throw new Error('Only a request that has not been started can be changed.');
  if (action === 'remove') list.splice(at, 1);
  else {
    const waiting = list.map((r, i) => (r.status === 'waiting' ? i : -1)).filter((i) => i >= 0);
    const other = waiting[waiting.indexOf(at) + (action === 'up' ? -1 : 1)];
    if (other !== undefined) [list[at], list[other]] = [list[other]!, list[at]!];
  }
  persist(project);
  return project;
}

const ticketNumber = (id: string) => Number(/^T(\d+)$/.exec(id)?.[1] ?? 0);

/**
 * A request for a finished product, before any ticket for it exists. It is
 * sized up, written into the specification as new or changed examples (which
 * the owner approves, as with the first version), fitted into the design if it
 * is large, and cut into tickets. From there the ordinary stages take over:
 * building, testing, security and documentation all run again.
 */
async function requestStep(project: Project, request: ChangeRequest): Promise<void> {
  const ws = project.workspace;
  await checkoutMain(ws);
  const about = `Request ${request.id}, which the product owner describes as ${request.kind === 'fault' ? 'something that is wrong' : 'something new'}. In their words:\n\n> ${request.text.replace(/\n/g, '\n> ')}`;
  const asked = project.questions.filter((q) => q.request === request.id);
  const answers = asked.length ? `The product owner's answers to your questions about it. These are final:\n\n${asked.map((q) => `- ${q.question}\n  Answer: ${q.answer ?? '(not answered)'}`).join('\n')}` : '';

  if (request.phase === 'triage') {
    const out = await runAgentForJson(project, { role: 'analyst', task: 'change_triage', outputFile: '.harness/tmp/triage.json', vars: { request: about } }, TriageSchema);
    Object.assign(request, { size: out.size, summary: out.summary });
    // A small request goes ahead on what the owner wrote; only a large one may come back with questions.
    const questions = out.size === 'large' ? out.questions.slice(0, 4) : [];
    if (questions.length) {
      project.questions.push(...questions.map((q, i) => ({ ...q, id: `${request.id}-q${i + 1}`, round: 1, stage: 'change' as const, request: request.id })));
      request.phase = 'questions';
      project.status = 'awaiting_answers';
      return;
    }
    request.phase = 'specify';
    return;
  }

  if (request.phase === 'questions') {
    request.phase = 'specify'; // the answers are in
    return;
  }

  if (request.phase === 'specify') {
    request.before ??= project.examples;
    const guidance = request.kind === 'fault'
      ? 'The owner says something is wrong. First find out which it is:\n\n- **The product does not do what an approved example says.** The example stands. If no existing example pins down exactly what goes wrong, add one that does, with the values from the owner\'s description: its test will fail today and pass once the fault is repaired.\n- **The product does what the examples say, and that is what the owner finds wrong.** Then an example was wrong or incomplete: correct it, or add the missing one.'
      : 'The owner wants something the product does not do today. Add the stories and examples that pin it down, following the owner\'s answers exactly. Change an existing example only where the new behaviour replaces the old.';
    const out = await runAgentForJson(project, { role: 'analyst', task: 'change_spec', outputFile: 'docs/examples.json', vars: { request: about, answers, guidance, current: JSON.stringify({ examples: project.examples, outcomes: (project.outcomes ?? []).map(({ statement, measure, examples }) => ({ statement, measure, examples })) }, null, 2), feedback: request.feedback ? `You wrote this request into the specification once already. The product owner then said:\n\n> ${request.feedback.replace(/\n/g, '\n> ')}\n\nRevise accordingly.` : '' } }, ExamplesSchema);
    const before = new Map(request.before.map((e) => [e.id, e]));
    const same = (a: Example, b: Example) => a.title === b.title && a.given === b.given && a.when === b.when && a.then === b.then;
    request.examples = {
      added: out.examples.filter((e) => !before.has(e.id)).map((e) => e.id),
      changed: out.examples.filter((e) => before.has(e.id) && !same(e, before.get(e.id)!)).map((e) => e.id),
      removed: request.before.filter((e) => !out.examples.some((x) => x.id === e.id)).map((e) => e.id),
    };
    const version = (project.spec?.version ?? 1) + 1;
    project.examples = out.examples;
    if (out.outcomes.length > 0) project.outcomes = out.outcomes.map((x, i) => ({ ...x, id: `O${i + 1}`, examples: x.examples.filter((e) => out.examples.some((k) => k.id === e)) }));
    writeExamplesDoc(ws, project.examples, version);
    await commitAll(ws, `docs: specification version ${version} (request ${request.id})`);
    project.spec = { version, hash: specHash(ws) };
    request.feedback = undefined;
    request.phase = request.size === 'large' ? 'design' : 'plan';
    const { added, changed, removed } = request.examples;
    const show = (e: Example) => `**${e.id} ${e.title}.** Given ${e.given}; when ${e.when}; then ${e.then}`;
    const touched = added.length + changed.length + removed.length;
    // What the product must do is the owner's to approve, exactly as for the first version.
    if (touched > 0 && gateRequired(project.autonomy, 'ideas')) {
      project.gate = { stage: 'plan', change: request.id, title: `Request ${request.id}: what will change in the specification`, summary: gateText(
        ['What this is', [`You asked: "${request.text.replace(/\s+/g, ' ').slice(0, 300)}"`, request.summary ?? '', `The analyst judged this a ${request.size} request and wrote it into the specification. Nothing has been built yet.`]],
        ['New examples', added.map((id) => show(project.examples.find((e) => e.id === id)!))],
        ['Examples that change', changed.flatMap((id) => [show(project.examples.find((e) => e.id === id)!), `Before, ${id} read: given ${before.get(id)!.given}; when ${before.get(id)!.when}; then ${before.get(id)!.then}`])],
        ['Examples that are removed', removed.map((id) => show(before.get(id)!))],
        ['What to check', ['Do the new and changed examples say what you meant?', 'Every other example stays exactly as it was, and its test keeps standing.']],
        ['What your approval does', [request.size === 'large' ? 'The architect fits it into the design, then it is cut into tickets and built.' : 'It is cut into tickets and built.', 'Testing, the security check and the documentation all run again afterwards.']],
      ), artifacts: ['docs/spec.md', 'docs/spec-examples.md'] };
      project.status = 'awaiting_approval';
    }
    return;
  }

  const affected = [...(request.examples?.added ?? []), ...(request.examples?.changed ?? [])];
  const affectedText = examplesText(project.examples.filter((e) => affected.includes(e.id))) || '(This request changes no example. The product must do what the existing examples already say.)';

  if (request.phase === 'design') {
    await runAgent(project, { role: 'architect', task: 'change_design', vars: { request: about, examples: affectedText } });
    loadChecks(ws); // still valid after the architect touched it
    await commitAll(ws, `docs: design for request ${request.id}`);
    request.phase = 'plan';
    return;
  }

  // Planning. If the owner sent an earlier plan for this request back, that plan's tickets are replaced.
  await firstLook(project); // a request can bring a new outside site or service with it
  project.tickets = project.tickets.filter((t) => t.request !== request.id);
  const taken = new Set(project.tickets.map((t) => t.id));
  const nextId = `T${Math.max(0, ...project.tickets.map((t) => ticketNumber(t.id))) + 1}`;
  const existing = project.tickets.map((t) => `- ${t.id} ${t.title} (${t.discipline}; ${t.allowedPaths.join(', ')})`).join('\n');
  const schema = ticketsSchema(affected).superRefine((value, ctx) => {
    const clash = value.tickets.map((t) => t.id).filter((tid) => taken.has(tid));
    if (clash.length) ctx.addIssue({ code: 'custom', message: `These ticket ids are already in use: ${clash.join(', ')}. Number new tickets from ${nextId}.` });
  });
  const out = await runAgentForJson(project, { role: 'planner', task: 'change_plan', outputFile: '.harness/tmp/tickets.json', vars: { request: about, examples: affectedText, existing, nextId, feedback: feedbackBlock(project.feedback.plan) } }, schema);
  const known = new Set([...taken, ...out.tickets.map((t) => t.id)]);
  const { changed = [], removed = [] } = request.examples ?? {};
  const fresh: Ticket[] = out.tickets.map((t, i) => {
    const mine = t.examples.filter((e) => changed.includes(e));
    const notes = [
      mine.length ? `These examples existed before and their meaning has changed: ${mine.join(', ')}. Find the existing tests for them and bring those in line with the new wording; do not add a second test for the same example.` : '',
      i === 0 && removed.length ? `These examples were removed from the specification: ${removed.join(', ')}. Delete their acceptance tests.` : '',
    ].filter(Boolean).join('\n\n');
    return { ...t, dependsOn: t.dependsOn.filter((d) => known.has(d) && d !== t.id), sensitive: t.sensitive || looksSensitive(t), status: 'todo', attempts: 0, request: request.id, testProblem: notes || undefined };
  });
  // An example whose meaning changed now belongs to the ticket that rebuilds it.
  for (const t of project.tickets) t.examples = t.examples.filter((e) => !changed.includes(e) && !removed.includes(e));
  project.tickets.push(...fresh);
  request.tickets = fresh.map((t) => t.id);
  // What was measured on the earlier version says nothing about the next one.
  Object.assign(project, { verification: undefined, security: undefined, readiness: undefined, documentation: undefined, retrospective: undefined, premortem: undefined });
  if (project.progress) Object.assign(project.progress, { testing: undefined, readiness: undefined });
  const list = fresh.map((t) => `- **${t.id}** ${t.title} — examples ${t.examples.join(', ') || 'none'}${t.dependsOn.length ? `, after ${t.dependsOn.join(', ')}` : ''}${t.sensitive ? ' — **sensitive**' : ''} — ${t.discipline}`).join('\n');
  request.phase = undefined; // from here the ordinary stages carry the request
  finishStage(project, 'plan', { title: `Request ${request.id}: the plan`, summary: `${gateText(
    ['What this is', [`Your request was cut into ${plural(fresh.length, 'ticket')}.`, request.summary ?? '', fresh.some((t) => t.sensitive) && 'A ticket marked sensitive (login, permissions, payments or personal data) always stops for your approval.']],
    ['What your approval does', ['The team builds these tickets. The rest of the product stays as it is.', 'Then testing, the security check and the documentation run again on the whole product.']],
  )}\n\n### The tickets\n\n${list}`, artifacts: [] });
  // Sent back with "request changes": the next pass plans again.
  if (project.stage === 'plan') request.phase = 'plan';
}

/**
 * Get the project's own checks passing again after a late repair, without the
 * owner. A repair made during testing or the security stage can leave an
 * acceptance test behind: the product rightly changed (a label, a message) and
 * a test still looks for the old one. Developers may not touch those tests, so
 * on their own they can never get out of it. So the QA engineer looks first
 * and sorts each failing test: out of date (it is brought back in line with its
 * approved example, which stands) or right (the product is at fault, and a
 * developer repairs it). Whatever the QA engineer changed is recorded and shown.
 */
async function mend(project: Project, cause: string): Promise<void> {
  const ws = project.workspace;
  const max = Math.max(1, getSettings().maxFixAttempts);
  let said = '';
  for (let round = 0; ; round++) {
    let v = await verify(project, 'HEAD');
    if (v.ok) {
      rememberVerified(project, v.tree);
      project.repairNote = undefined;
      return;
    }
    if (round >= max) throw new Error(`${cause}, and ${plural(max, 'round')} of repair did not get them passing again.${said ? `\n\nThe QA engineer looked at the failing acceptance tests and found: ${said}` : ''}\n\n${describeFailures(v.results).slice(0, 1500)}`);
    const note = project.repairNote ? `\n\nThe product owner says:\n\n${project.repairNote}` : '';
    let atFault = '';
    if (v.results.some((c) => !c.ok && c.name === 'acceptance')) {
      const out = await runAgentForJson(project, { role: 'tester', task: 'acceptance_repair', outputFile: '.harness/tmp/test-repair.json', vars: { failures: `${describeFailures(v.results.filter((c) => !c.ok && c.name === 'acceptance')).slice(0, 6000)}${note}` } }, TestRepairSchema);
      const committed = await commitAll(ws, 'test: acceptance tests brought back in line with their approved examples');
      if (committed && out.changed.length > 0) (project.testRepairs ??= []).push({ at: new Date().toISOString(), summary: out.summary, changed: out.changed });
      said = out.summary;
      atFault = out.productAtFault.length ? `\n\nThe QA engineer checked the failing acceptance tests against their approved examples and found the product at fault in these:\n${out.productAtFault.map((f) => `- ${f.test}: ${f.why}`).join('\n')}` : '';
      persist(project);
      v = await verify(project, 'HEAD');
      if (v.ok) continue; // the top of the loop records it and returns
    }
    await runAgent(project, { role: dominantDiscipline(project), task: 'verify_fix', label: 'get the checks passing', vars: { problem: `${cause}. Get them passing again by repairing the product; the acceptance tests are the QA engineer's and stay as they are.\n\n${describeFailures(v.results).slice(0, 6000)}${atFault}${note}` } });
    await commitAll(ws, 'fix: get the checks passing again');
  }
}

/**
 * What is prepared for the architect before it designs: facts looked up from
 * current sources, and the product's core module designed several different
 * ways by designers who do not see each other's work. Both are help, never a
 * gate: whatever cannot be produced is simply absent. Kept when the stage is
 * repeated after the owner asks for changes, so the cost is paid once.
 */
async function groundwork(project: Project): Promise<void> {
  const ws = project.workspace;
  const settings = getSettings();
  const wantResearch = settings.research !== false && !project.research;
  const wantDesigns = settings.designTwice !== false && !project.designs;
  if (!wantResearch && !wantDesigns) return;
  await commitAll(ws, 'docs: how people will use it');
  if (wantResearch) {
    try {
      const found = await runAgentForJson(project, { role: 'architect', task: 'research', outputFile: '.harness/tmp/research.json', vars: {} }, ResearchSchema);
      project.research = { checked: found.checked, findings: found.findings, at: new Date().toISOString() };
      await commitAll(ws, 'docs: research for the design');
    } catch {
      await discardChanges(ws).catch(() => undefined);
    }
    persist(project);
  }
  if (!wantDesigns) return;
  const sha = await shaOf(ws, 'main');
  const design = async (n: number): Promise<DesignOption | undefined> => {
    const dir = workDir(project.id, `design-${n + 1}`);
    const direction = DESIGN_DIRECTIONS[n]!;
    try {
      await checkoutClean(ws, sha, dir);
      const out = await runAgentForJson(project, { role: 'architect', task: 'interface_design', cwd: dir, label: direction.name.toLowerCase(), preferFallback: n === 1, outputFile: `.harness/tmp/design-${n + 1}.json`, vars: { constraint: direction.brief } }, DesignSchema);
      return { direction: direction.name, ...out };
    } catch {
      return undefined;
    } finally {
      await removeClean(ws, dir).catch(() => undefined);
    }
  };
  const order = DESIGN_DIRECTIONS.map((_, n) => n);
  const made = settings.parallelAgents > 1 ? await Promise.all(order.map(design)) : await order.reduce<Promise<(DesignOption | undefined)[]>>(async (acc, n) => [...(await acc), await design(n)], Promise.resolve([]));
  const options = made.filter((o): o is DesignOption => o !== undefined);
  // One design is not a comparison.
  if (options.length >= 2) project.designs = { options, at: new Date().toISOString() };
  persist(project);
}

function designsBlock(project: Project): string {
  if (!project.designs) return '';
  const one = (o: DesignOption, i: number) => [`### Design ${i + 1}: ${o.direction}`, `Core module: ${o.module}. ${o.purpose}`, `Interface:\n${o.interface}`, `In use:\n${o.usage}`, `Hides: ${o.hides}`, `Needs handed in: ${o.dependencies}`, `Strengths: ${o.strengths.join(' ') || 'none given'}`, `Costs: ${o.costs.join(' ') || 'none given'}`].join('\n\n');
  return [
    `## The core module was designed ${project.designs.options.length} ways`,
    'Designers who did not see each other\'s work each designed the product\'s core module, pulling in a different direction. Compare the designs on depth (how much a caller gets for how little it must learn), on where a later change would concentrate, and on where the seam sits. Then choose the strongest, or combine parts of several, and build the architecture on that choice. Be decisive.',
    ...project.designs.options.map(one),
    'Record your choice by writing `.harness/tmp/design-choice.json`, exactly in this shape: `{"chosen":2,"why":"two plain sentences for a product owner: what this choice makes easy, and what was given up"}`. `chosen` is the number of the design you followed, or `0` if you combined them.',
  ].join('\n\n');
}

/** After a developer finishes: put the files they changed into the project's standard formatting, so nobody spends attention on it. */
async function tidy(project: Project, ticket: Ticket, dir: string): Promise<void> {
  const off = [...SPEC_FILES, ...(project.protectedTests ?? [])];
  const files = (await changedFilesFromMain(dir)).filter((f) => !f.startsWith('.harness/') && !f.startsWith('docs/') && !off.includes(f) && fs.existsSync(path.join(dir, f)) && fs.statSync(path.join(dir, f)).isFile());
  const done = await formatFiles(dir, files);
  if (done === undefined) return;
  if (!done) {
    await discardChanges(dir).catch(() => undefined); // a formatter that stopped half way leaves nothing behind
    return;
  }
  await commitAll(dir, `${ticket.id}: formatting`);
}

/**
 * The Improve stage. Once everything is built, the architect reviews the code
 * as a whole and proposes refactors. Each one chosen becomes a ticket that
 * goes through the same checks as any other, with one extra rule that needs no
 * trust: the acceptance tests cannot be edited and must still pass, so
 * behaviour cannot have changed in any way the examples cover. A refactor that
 * cannot be made to pass is dropped, not forced; the product is no worse for it.
 */
async function improveStage(project: Project): Promise<void> {
  const ws = project.workspace;
  await checkoutMain(ws);

  if (!project.refactoring) {
    const notes = project.tickets.flatMap((t) => [...(t.review?.improvements ?? []), ...(t.standards?.findings ?? []).filter((f) => f.severity === 'minor').map((f) => `${f.rule ? `${f.rule}: ` : ''}${f.file ? `${f.file} ` : ''}${f.summary}`)].map((n) => `- (noted while reviewing ${t.id}) ${n}`)).join('\n') || '- (the reviewers noted nothing)';
    const out = await runAgentForJson(project, { role: 'architect', task: 'arch_review', outputFile: '.harness/tmp/refactors.json', vars: { reviewerNotes: notes, feedback: feedbackBlock(project.feedback.improve) } }, RefactorsSchema);
    delete project.feedback.improve;
    project.refactoring = { summary: out.summary, candidates: out.candidates.map((c) => ({ ...c, status: 'proposed' as const })), decided: false };
    if (out.candidates.length === 0) {
      project.refactoring.decided = true;
    } else if (gateRequired(project.autonomy, 'improve')) {
      project.gate = { stage: 'improve', title: `${out.candidates.length} possible improvement(s) to the code`, summary: gateText(
        ['What this is', ['The product is built. The architect looked at the code as a whole and proposes ways to make it simpler to work on.', ...sentences(out.summary).slice(0, 4)]],
        ['What to do', ['Tick the improvements you want carried out. Choosing none is fine.', 'High value with low risk is the safest kind to accept.']],
        ['Worth knowing', ['None of these change what the product does.', 'Each one is done as its own ticket and must pass every existing check.', 'One that cannot be made to pass is dropped, and the code is left as it was.']],
      ), artifacts: [] };
      project.status = 'awaiting_approval';
      return;
    } else {
      // Without the owner in the loop, only do what is clearly worth it and unlikely to go wrong.
      chooseRefactors(project, out.candidates.filter((c) => c.value === 'high' && c.risk === 'low').map((c) => c.id));
    }
    persist(project);
  }

  if (presentQueuedGate(project)) return;
  const next = project.tickets.find((t) => t.kind === 'refactor' && t.status === 'todo');
  if (next) {
    try {
      await ensureBaseline(project, next);
      const baseSha = await shaOf(ws, 'main');
      next.status = 'in_progress';
      await branchWorkspace(ws, branchOf(next), ticketDir(project, next));
      await settleTicket(project, next, await buildTicket(project, next, ticketDir(project, next), baseSha));
      presentQueuedGate(project);
    } catch (err) {
      if (next.status !== 'blocked') throw err; // an interruption or a broken main branch, not this refactor's failure
      const candidate = project.refactoring.candidates.find((c) => c.id === next.id);
      if (candidate) Object.assign(candidate, { status: 'abandoned', note: (err instanceof Error ? err.message : String(err)).slice(0, 600) });
      project.tickets = project.tickets.filter((t) => t !== next); // nothing was merged, so nothing needs undoing
      await removeClean(ws, ticketDir(project, next));
    }
    const done = project.tickets.find((t) => t === next && t.status === 'done');
    if (done) project.refactoring.candidates.find((c) => c.id === next.id)!.status = 'done';
    return; // one ticket per step; the engine comes back for the next
  }

  for (const t of project.tickets) if (t.kind === 'refactor' && t.status === 'done') project.refactoring.candidates.find((c) => c.id === t.id)!.status = 'done';
  if (project.tickets.some((t) => t.kind === 'refactor')) {
    // The structure changed, so the evidence about the combined result is taken again.
    const combined = await verify(project, 'main');
    project.integration = combined.results;
    for (const t of project.tickets) t.exampleResults = exampleEvidence(combined, t.examples);
    if (!combined.ok) throw new Error(`After the code improvements, the checks fail on the combined result (commit ${combined.sha.slice(0, 8)}):\n\n${describeFailures(combined.results).slice(0, 1500)}`);
    rememberVerified(project, combined.tree);
  }
  advance(project);
}

const SERIOUS = (f: TestFinding) => f.severity !== 'minor';
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The Test stage: people-shaped testing of the finished product. Each persona
 * in the playbook uses it their own way, and a UX tester checks it against the
 * design. Serious findings go to the right kind of developer, then everything
 * is tested again, a limited number of times.
 */
async function verifyStage(project: Project): Promise<void> {
  const ws = project.workspace;
  const max = getSettings().maxFixAttempts;
  const personas = loadPersonas();
  await checkoutMain(ws);
  // A project that was past its architecture when the harness learned to do this, or whose design changed since, gets its list now.
  await listOutside(project);
  await syncRealDoc(project);
  let problems: Partial<Record<Discipline, string>> = project.feedback.verify ? { [dominantDiscipline(project)]: `The product owner asked for this after testing:\n\n${project.feedback.verify}` } : {};

  for (let attempt = 0; ; attempt++) {
    for (const [area, problem] of Object.entries(problems) as [Discipline, string][]) {
      await runAgent(project, { role: area, task: 'verify_fix', vars: { problem } });
      await commitAll(ws, `fix: ${area} problems found in testing`);
    }
    // Whatever state the stage is entered in, testers only ever look at a product whose own checks pass.
    if (Object.keys(problems).length > 0) await mend(project, 'A fix for problems found in testing left the project\'s checks failing');
    else if (attempt === 0 && !(project.progress?.verifiedTrees ?? []).includes(await treeOf(ws, 'HEAD'))) await mend(project, 'The project\'s checks were failing when testing started');
    // Each tester's report is saved as it arrives. If the stage is interrupted, testers that
    // already reported on this exact content are not run again.
    const tree = await treeOf(ws, 'HEAD');
    const saved = (project.progress ??= {});
    if (saved.testing?.tree !== tree) saved.testing = { tree, reports: {} };
    const reports = saved.testing.reports;
    // Testers only look and report, so they can work side by side. Each gets its own copy of the
    // code and its own port number, so that two of them starting the product do not collide.
    // One more tester tries the product on the real sites and services it depends on, where there are any and there is a way to get to them.
    const real = livePlan(project);
    const testers: { name: string; job: AgentJob; real?: LivePlan }[] = [
      ...personas.map((persona) => ({ name: persona.name, job: { role: 'persona_tester' as const, task: 'persona_test' as const, persona: persona.name, outputFile: `.harness/tmp/test-${slug(persona.name)}.json`, vars: { personaName: persona.name, persona: persona.text } } })),
      { name: 'UX tester', job: { role: 'ux_tester' as const, task: 'ux_test' as const, outputFile: '.harness/tmp/test-ux.json' } },
      ...(real ? [{ name: 'Live check', job: real.job, real }] : []),
    ];
    const reportsIn = await mapLimit(testers, getSettings().parallelAgents, async (t, i) => {
      const earlier = TestReportSchema.safeParse(reports[t.name]);
      if (earlier.success && reports[t.name] !== undefined) return earlier.data;
      const dir = workDir(project.id, `run-test-${slug(t.name)}`);
      await checkoutClean(ws, await shaOf(ws, 'HEAD'), dir);
      try {
        const job = { ...t.job, cwd: dir, env: { PORT: String(4400 + i) }, outputFile: t.job.outputFile! };
        let out: z.infer<typeof TestReportSchema>;
        if (t.real) {
          try {
            const { out: report, ...evidence } = await visitReal(project, job, LiveReportSchema);
            recordLive(project, t.real, report, evidence);
            out = report;
          } catch (err) {
            // Trying the real thing never holds the project up. That it could not be done is written down and shown.
            const why = `The tester's run did not finish: ${(err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 400)}`;
            if (project.real) project.real.live = { at: new Date().toISOString(), ran: false, why, places: t.real.places.map((p) => ({ id: p.id, reached: false, why, saw: '', pages: 0, walls: 0, blocked: 0 })) };
            persist(project);
            return { applicable: false, summary: `The product could not be tried on the real thing. ${why}`, exercised: '', findings: [] };
          }
        } else out = await runAgentForJson(project, job, TestReportSchema);
        reports[t.name] = out;
        persist(project);
        return out;
      } finally {
        await removeClean(ws, dir);
      }
    });
    rethrowFirst(reportsIn);
    const coverage: NonNullable<Project['verification']>['coverage'] = [];
    const findings: TestFinding[] = [];
    for (const [i, t] of testers.entries()) {
      const out = (reportsIn[i] as PromiseFulfilledResult<z.infer<typeof TestReportSchema>>).value;
      coverage.push({ tester: t.name, applicable: out.applicable, summary: out.summary, exercised: out.exercised });
      if (out.applicable) findings.push(...out.findings.map((f) => ({ ...f, source: t.name })));
    }

    const serious = findings.filter(SERIOUS);
    project.verification = { verdict: serious.length ? 'fail' : 'pass', coverage, findings };
    persist(project);
    if (serious.length === 0 || attempt >= max) break;
    problems = {};
    for (const area of DISCIPLINES) {
      const mine = serious.filter((f) => f.area === area);
      if (mine.length) problems[area] = mine.map((f) => `- [${f.severity}] (${f.source}) ${f.title}${f.detail ? `\n  ${f.detail}` : ''}`).join('\n');
    }
  }

  delete project.feedback.verify;
  writeTestReport(project);
  await commitAll(ws, 'docs: test report');
  const v = project.verification!;
  const serious = v.findings.filter(SERIOUS).length;
  const gate = { title: `Test report: ${v.verdict.toUpperCase()}`, summary: gateText(
    ['What happened', [`${plural(v.coverage.filter((c) => c.applicable).length, 'tester')} used the finished product the way different people would.`, `They reported ${plural(v.findings.length, 'finding')}. ${serious === 0 ? 'None is serious.' : `${serious} ${serious === 1 ? 'is' : 'are'} serious.`}`]],
    ['The serious findings', v.findings.filter(SERIOUS).slice(0, 6).map((f) => `**${f.title}** (found by: ${f.source})`)],
    ['On the real thing', liveLines(project)],
    ['Tests the QA engineer updated', (project.testRepairs ?? []).flatMap((r) => r.changed).length ? ['Repairs during testing changed wording or behaviour that some acceptance tests still expected in its old form. The QA engineer brought those tests back in line with their approved examples, which did not change:', ...(project.testRepairs ?? []).flatMap((r) => r.changed).slice(0, 6).map((c) => `**${c.test}.** ${c.why}`)] : []],
    ['What to do', serious ? ['Choose "Request changes" and say which findings must be fixed.', 'Or approve, to accept the product as it is.'] : ['Look through the table below, then approve to go on to the security check.']],
  ), artifacts: ['docs/test-report.md'] };
  if (serious > 0) {
    project.gate = { stage: 'verify', ...gate, reasons: [`Testers found serious problems that ${max} round(s) of automatic fixes did not resolve.`] };
    project.status = 'awaiting_approval';
  } else {
    finishStage(project, 'verify', gate);
  }
}

/** Where owner feedback after testing is sent when it names no area: the discipline with the most tickets. */
export function dominantDiscipline(project: Project): Discipline {
  const count = (d: Discipline) => project.tickets.filter((t) => t.discipline === d).length;
  return [...DISCIPLINES].sort((a, b) => count(b) - count(a))[0]!;
}

/** Generated from the testers' structured findings, so the report cannot say more than they reported. */
function writeTestReport(project: Project): void {
  const v = project.verification!;
  const lines = [
    '# Test report',
    '',
    `Verdict: **${v.verdict}**. ${v.findings.length} finding(s).`,
    '',
    '## Who tested and what they actually did',
    '',
    '| Tester | Took part | What was exercised | Summary |',
    '|---|---|---|---|',
    ...v.coverage.map((c) => `| ${c.tester} | ${c.applicable ? 'yes' : 'not applicable to this product'} | ${cell(c.exercised || 'not stated')} | ${cell(c.summary)} |`),
    '',
    ...liveReport(project),
    '## Findings',
    '',
    ...(v.findings.length === 0 ? ['None.'] : v.findings.map((f) => `- **${f.severity}** (${f.source}, for ${f.area}) ${f.title}${f.detail ? `\n  ${f.detail.replace(/\n/g, ' ')}` : ''}`)),
    '',
  ];
  fs.writeFileSync(path.join(project.workspace, 'docs/test-report.md'), lines.join('\n'));
}

/**
 * The Secure stage has two different jobs: an audit (reading code,
 * configuration and dependencies for weaknesses) and a penetration test
 * (attacking a running copy to show which weaknesses are real).
 */
async function securityStage(project: Project): Promise<void> {
  const ws = project.workspace;
  await checkoutMain(ws);
  if (project.feedback.security) {
    await runAgent(project, { role: dominantDiscipline(project), task: 'security_fix', vars: { problem: `The product owner asked for these to be fixed:\n\n${project.feedback.security}` } });
    await commitAll(ws, 'fix: address security findings');
    await mend(project, 'The security fix left the project\'s checks failing');
    delete project.feedback.security; // the fix is committed; an interrupted stage must not apply it twice
    persist(project);
  }
  const readyCopy = workDir(project.id, 'readiness');
  // The readiness check reads the product and writes one report. Its report is held back until the other
  // reports are committed, so that it cannot disturb what they were made from.
  const startReadiness = async (): Promise<{ result: z.infer<typeof ReadinessSchema>; report: string } | undefined> => {
    try {
      await checkoutClean(ws, await shaOf(ws, 'HEAD'), readyCopy);
      const result = await runAgentForJson(project, { role: 'devops', task: 'readiness', cwd: readyCopy, outputFile: '.harness/tmp/readiness.json', vars: {} }, ReadinessSchema);
      const file = path.join(readyCopy, 'docs/readiness-report.md');
      return { result, report: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' };
    } catch {
      return undefined; // the readiness check is advice; failing to produce it must not stop the project
    } finally {
      await removeClean(ws, readyCopy).catch(() => undefined);
    }
  };
  const scan = await runScanners(ws);
  const scannerResults = [...scan.notes.map((n) => `- ${n}`), ...scan.findings.map((f) => `- [${f.severity}] ${f.title} (${f.file ?? 'n/a'})`), scan.findings.length === 0 ? '- Scanners reported no findings.' : ''].join('\n');
  // The audit is saved once done, so an interruption during the penetration test does not repeat it.
  const saved = (project.progress ??= {});
  const earlier = saved.audit?.tree === (await treeOf(ws, 'HEAD')) ? SecuritySchema.safeParse(saved.audit.result) : undefined;
  // An interrupted stage keeps a readiness check that was made from the same content as the audit it kept.
  const keptReady = earlier?.success ? (saved.readiness as { result: z.infer<typeof ReadinessSchema>; report: string } | undefined) : undefined;
  if (!earlier?.success) saved.readiness = undefined;
  // With more than one agent allowed, the readiness check runs beside the audit and the penetration test.
  const besides = !keptReady && getSettings().parallelAgents > 1 ? startReadiness().then((r) => { saved.readiness = r; return r; }) : undefined;
  let audit: z.infer<typeof SecuritySchema>;
  if (earlier?.success) {
    audit = earlier.data;
  } else {
    audit = await runAgentForJson(project, { role: 'security', task: 'security', outputFile: '.harness/tmp/security.json', vars: { scannerResults } }, SecuritySchema);
    await commitAll(ws, 'docs: security audit report');
    saved.audit = { tree: await treeOf(ws, 'HEAD'), result: audit };
    persist(project);
  }
  const auditResults = audit.findings.map((f) => `- [${f.severity}] ${f.title} (${f.file ?? 'n/a'})`).join('\n') || '- The audit reported no findings.';
  let pentest: z.infer<typeof SecuritySchema>;
  try {
    pentest = await runAgentForJson(project, { role: 'pentester', task: 'pentest', outputFile: '.harness/tmp/pentest.json', vars: { auditResults } }, SecuritySchema);
  } catch (err) {
    await besides; // do not leave an agent running behind a stage that has stopped
    persist(project);
    throw err;
  }
  const findings: SecurityFinding[] = [...scan.findings, ...audit.findings.map((f) => ({ ...f, source: 'agent' as const })), ...pentest.findings.map((f) => ({ ...f, source: 'pentest' as const }))];
  const grave = findings.filter((f) => f.severity === 'critical' || f.severity === 'high').slice(0, 12);
  if (grave.length > 0 && getSettings().secondOpinions !== false) {
    try {
      const list = grave.map((f, i) => `${i + 1}. [${f.severity}] ${f.title}${f.file ? ` (${f.file})` : ''}${f.recommendation ? ` — suggested fix: ${f.recommendation}` : ''}`).join('\n');
      const out = await runAgentForJson(project, { role: 'reviewer', task: 'severity_check', label: 'second opinion', outputFile: '.harness/tmp/severity.json', vars: { findings: list } }, SeveritySchema);
      for (const r of out.ratings) if (grave[r.n - 1]) grave[r.n - 1]!.second = { severity: r.severity, why: r.why };
    } catch {
      // The first rating stands on its own.
    }
  }
  // The verdict follows the first rating: a disagreement is shown to the owner, it never waves a finding through.
  const failing = findings.some((f) => f.severity === 'critical' || f.severity === 'high');
  project.security = { verdict: failing ? 'fail' : 'pass', summary: `**Audit:** ${audit.summary}\n\n**Penetration test:** ${pentest.summary}\n\n${scan.notes.join(' ')}`, findings };
  await commitAll(ws, 'docs: security audit and penetration test reports');
  // Safe is not the same as ready: would it survive an ordinary bad day with real users?
  const ready = keptReady ?? (besides ? await besides : await startReadiness());
  saved.readiness = ready;
  project.readiness = ready ? { verdict: ready.result.findings.some((f) => f.severity === 'blocker') ? 'not_ready' : 'ready', summary: ready.result.summary, findings: ready.result.findings } : undefined;
  if (ready?.report) fs.writeFileSync(path.join(ws, 'docs/readiness-report.md'), ready.report);
  await commitAll(ws, 'docs: readiness report');
  const notReady = project.readiness?.verdict === 'not_ready';
  delete project.feedback.security;

  const gate = { title: `Security report: ${failing ? 'FAIL' : 'PASS'}`, summary: gateText(
    ['What happened', ['Scanners looked for leaked passwords and unsafe building blocks.', 'A security auditor read the code, and a penetration tester attacked a running copy of the product.', findings.length === 0 ? 'They found nothing.' : `They reported ${plural(findings.length, 'finding')}: ${(['critical', 'high', 'medium', 'low'] as const).map((sev) => [sev, findings.filter((f) => f.severity === sev).length] as const).filter(([, n]) => n > 0).map(([sev, n]) => `${n} ${sev}`).join(', ')}.`]],
    ['What the auditor says', sentences(audit.summary).slice(0, 4)],
    ['What the penetration tester says', sentences(pentest.summary).slice(0, 4)],
    ['Where a second model disagrees', grave.filter((f) => f.second && f.second.severity !== f.severity).map((f) => `**${f.title}** was rated ${f.severity}. A second model rates it ${f.second!.severity}: ${f.second!.why}`)],
    ['Worth knowing', scan.notes],
    ['Ready for real use?', project.readiness ? [sentences(project.readiness.summary)[0] ?? '', project.readiness.findings.length === 0 ? 'Nothing was found that would hurt real users on a bad day.' : `${plural(project.readiness.findings.length, 'point')} to consider: ${(['blocker', 'major', 'minor'] as const).map((sev) => [sev, project.readiness!.findings.filter((f) => f.severity === sev).length] as const).filter(([, n]) => n > 0).map(([sev, n]) => `${n} ${sev}`).join(', ')}.`, ...project.readiness.findings.filter((f) => f.severity === 'blocker').slice(0, 4).map((f) => `**${f.title}**${f.fix ? ` What to do: ${f.fix}` : ''}`)] : []],
    ['What to do', failing || notReady ? [notReady && !failing ? 'The product is safe as far as the audit can tell, but something would stop or hurt real users.' : '', failing ? 'A critical or high finding is a weakness an attacker could plausibly use against your users or their data.' : '', 'Choose "Request changes" and say what must be fixed. This is the usual choice.', 'Or approve, to accept it as it is.'] : failing ? ['A critical or high finding is a weakness an attacker could plausibly use against your users or their data.', 'Choose "Request changes" to have the findings fixed. This is the usual choice.', 'Or approve, to accept the risk as it is.'] : ['Approve to go on to the documentation.']],
  ), artifacts: existing(ws, ['docs/security-report.md', 'docs/pentest-report.md', 'docs/readiness-report.md']) };
  if (failing || notReady) {
    // Hard stop: a serious finding is never waved through automatically.
    project.gate = { stage: 'security', ...gate, reasons: [failing ? 'The security audit or penetration test found a critical or high severity problem.' : '', notReady ? 'The readiness check found something that would stop or hurt real users.' : ''].filter(Boolean) };
    project.status = 'awaiting_approval';
  } else {
    finishStage(project, 'security', gate);
  }
}

/**
 * The Document stage. A technical writer writes for three readers from the
 * finished product. Because documentation that describes things the product
 * does not do is worse than none, a different agent then follows each guide
 * step by step, and the writer revises what did not hold up.
 */
async function documentStage(project: Project): Promise<void> {
  const ws = project.workspace;
  const max = getSettings().maxFixAttempts;
  await checkoutMain(ws);
  let problem = project.feedback.document ? `The product owner asked for these changes to the documentation:\n\n${project.feedback.document}` : '';

  for (let attempt = 0; ; attempt++) {
    const out = await runAgentForJson(project, { role: 'writer', task: 'docs_write', outputFile: '.harness/tmp/docs.json', vars: { problem: problem || '(This is the first draft; nothing to correct yet.)' } }, GuidesSchema);
    for (const g of out.guides) if (g.applicable) requireFile(ws, g.file, 'technical writer');
    requireFile(ws, 'README.md', 'technical writer');
    await commitAll(ws, 'docs: user, administrator and developer guides');

    const check = await runAgentForJson(project, { role: 'tester', task: 'docs_check', outputFile: '.harness/tmp/docs-check.json' }, TestReportSchema);
    // Guides are the place a real key or password most easily gets pasted as an "example".
    const leaked = (await scanSecrets(ws)).filter((f) => GUIDE_FILES.some((g) => f.file?.startsWith(g)));
    const findings: Documentation['findings'] = [
      ...leaked.map((f) => ({ severity: 'blocker' as const, title: `${f.title} (${f.file})`, detail: 'Replace it with an obviously fake placeholder.' })),
      ...check.findings.map((f) => ({ severity: f.severity, title: f.title, detail: f.detail })),
    ];
    const serious = findings.filter((f) => f.severity !== 'minor');
    project.documentation = { verdict: serious.length ? 'fail' : 'pass', guides: out.guides, exercised: check.exercised, findings };
    persist(project);
    if (serious.length === 0 || attempt >= max) break;
    problem = `Someone followed your guides step by step and these things did not work or did not match the product. Correct the guides; do not change the product:\n\n${serious.map((f) => `- [${f.severity}] ${f.title}${f.detail ? `\n  ${f.detail}` : ''}`).join('\n')}`;
  }

  delete project.feedback.document;
  const d = project.documentation!;
  const written = d.guides.filter((g) => g.applicable);
  const serious = d.findings.filter((f) => f.severity !== 'minor').length;
  const gate = {
    title: `Documentation: ${d.verdict === 'pass' ? 'checked' : 'problems remain'}`,
    summary: gateText(
      ['What happened', [`A technical writer wrote ${plural(written.length, 'guide')} for the people who use, run and maintain the product.`, d.guides.some((g) => !g.applicable) && `Not needed for this product: ${d.guides.filter((g) => !g.applicable).map((g) => g.audience.replace('_', ' ')).join(', ')}.`, 'A second agent then followed the guides step by step.', ...sentences(d.exercised || 'It did not say what it ran.').slice(0, 3)]],
      ['What it found', [d.findings.length === 0 ? 'Every step it followed worked as written.' : `${plural(d.findings.length, 'place')} where a guide did not work or did not match the product. ${serious === 0 ? 'None is serious.' : `${serious} ${serious === 1 ? 'is' : 'are'} serious.`}`]],
      ['What your approval does', ['The project is finished. Everything is in the main version in the project folder.']],
    ),
    artifacts: ['README.md', ...written.map((g) => g.file).filter((f) => f !== 'README.md')],
  };
  if (serious > 0) {
    project.gate = { stage: 'document', ...gate, reasons: [`Following the guides still fails in places after ${max} round(s) of corrections.`] };
    project.status = 'awaiting_approval';
  } else {
    finishStage(project, 'document', gate);
  }
}

/** A generated record tracing every approved example to the ticket, checks and review that delivered it. No agent writes this. */
function writeDeliveryRecord(project: Project): void {
  const lines = [
    `# Delivery record: ${project.name}`,
    '',
    `Specification version ${project.spec?.version ?? 1}. Security verdict: ${project.security?.verdict ?? 'not run'}.`,
    '',
    '## Examples, the check that exercised each, and the revisions verified',
    '',
    '| Example | Ticket | Result | Line in the acceptance test output | Verified commit | On base | Attempts | Review |',
    '|---|---|---|---|---|---|---|---|',
    ...project.examples.map((e) => {
      const t = project.tickets.find((x) => x.examples.includes(e.id));
      const ev = t?.exampleResults?.[e.id];
      const result = ev?.state === 'passed' ? 'passed' : ev?.state === 'failed' ? 'FAILED' : 'no matching test line seen';
      return `| ${e.id} ${cell(e.title)} | ${t?.id ?? 'NONE'} | ${result} | ${ev?.line ? `\`${cell(ev.line)}\`` : '-'} | ${t?.evidence ? `\`${t.evidence.candidateSha.slice(0, 8)}\`` : '-'} | ${t?.evidence ? `\`${t.evidence.baseSha.slice(0, 8)}\`` : '-'} | ${t?.attempts ?? '-'} | ${t?.review?.verdict ?? 'n/a'} |`;
    }),
    '',
    '## Checks on the combined result',
    '',
    ...(project.integration ?? []).map((c) => `- \`${c.command}\`: ${c.ok ? 'passed' : 'FAILED'}${c.sha ? ` on commit \`${c.sha.slice(0, 8)}\`` : ''}, run on a clean copy`),
    '',
    '## Ideas',
    '',
    ...(project.ideas?.items.length ? project.ideas.items.map((i) => `- ${i.id} ${i.title}: ${i.decision === 'now' ? 'built in this version' : i.decision === 'later' ? 'kept for a later version' : 'not wanted'}`) : ['None suggested.']),
    '',
    '## Code improvements',
    '',
    ...(project.refactoring?.candidates.length ? project.refactoring.candidates.map((c) => `- ${c.id} ${c.title}: ${c.status.replace('_', ' ')}${c.note ? ` (${cell(c.note).slice(0, 200)})` : ''}`) : ['None proposed.']),
    '',
    '## Testing by personas and UX',
    '',
    project.verification ? `Verdict: ${project.verification.verdict}. ${project.verification.findings.length} finding(s); see \`docs/test-report.md\`.` : 'Not run.',
    '',
    '## On the real thing',
    '',
    ...liveLines(project).map((l) => `- ${l}`),
    '',
    '## Documentation',
    '',
    ...(project.documentation ? project.documentation.guides.map((g) => `- ${g.audience.replace('_', ' ')}: ${g.applicable ? `\`${g.file}\`` : 'not applicable to this product'}`).concat(`- Checked by following the guides: ${project.documentation.verdict}, ${project.documentation.findings.length} finding(s).`) : ['Not written.']),
    '',
    '## Warnings',
    '',
    ...(project.tickets.flatMap((t) => (t.warnings ?? []).map((w) => `- ${t.id}: ${w}`)).concat(project.runs.filter((r) => r.reverted?.length).map((r) => `- ${r.role} (${r.task}${r.ticketId ? ` ${r.ticketId}` : ''}) tried to change files it was not allowed to: ${r.reverted!.join(', ')}`))),
    '',
  ];
  fs.mkdirSync(path.join(project.workspace, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(project.workspace, 'docs/delivery-record.md'), lines.join('\n'));
}

// ---------- small file helpers ----------

function requireFile(ws: string, rel: string, role: string): void {
  if (!fs.existsSync(path.join(ws, rel))) throw new Error(`The ${role} agent finished without writing ${rel}.`);
}

function existing(ws: string, rels: string[]): string[] {
  return rels.filter((r) => fs.existsSync(path.join(ws, r)));
}

export function listDocs(ws: string, dir = 'docs'): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(ws, rel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith('.md')) out.push(child);
    }
  };
  walk(dir);
  return out.sort();
}

