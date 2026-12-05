import crypto from 'node:crypto';
import { redact } from '../../shared/redact.ts';
import { cleanHost, covers } from '../../shared/tools.ts';
import type { Approval, Project, RoleId, TaskId } from '../../shared/types.ts';

// Asking the owner, in the moment.
//
// An agent with a browser may read anything, and change things on this
// computer. To change something on a real site (post, send, save, delete) it
// has to ask first. The owner sees a card and says: allow this step, allow the
// site for the whole project, or no. The guard on the agent's browser asks
// this module before it lets any such request through, so what is enforced is
// the owner's answer and not the agent's good behaviour.
//
// What it does not do: an agent also has a command line, and a program run
// from there is not behind the browser's guard. This is a brake for a
// well-meaning agent, and a record of what was allowed. It is not a wall.

const LOCAL = ['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'];
/** How long an agent waits for the owner before it carries on without the step. */
export const waitMs = () => Math.max(1000, Number(process.env.CODEHARNESS_APPROVAL_WAIT_MS) || 10 * 60_000);
/** How long "allow this step" stays open. */
export const onceMs = () => Math.max(1000, Number(process.env.CODEHARNESS_APPROVAL_ONCE_MS) || 5 * 60_000);
/** More questions than this from one agent in one run is not asking, it is nagging. */
const MAX_ASKS = 8;

interface OpenRun {
  /** The copy of the project this run's agent is working on. Questions and answers are kept on it. */
  project: Project;
  token: string;
  role: RoleId;
  task: TaskId;
  asked: number;
}

/** The agents working right now that hold a browser. Kept in memory: a permission never outlives the harness. */
const runs = new Map<string, OpenRun>();
const waiting = new Map<string, Set<() => void>>();

let projects: { load: (id: string) => Project; save: (project: Project) => void } | undefined;
/** Set by the engine, which knows which copy of a project is the one being worked on, and how to save it. */
export const bindProjects = (binding: NonNullable<typeof projects>): void => { projects = binding; };

/** A run that is handed a browser gets a pass of its own, which its guard and its "ask the owner" tool show when they talk to the harness. */
export function openRun(runId: string, project: Project, role: RoleId, task: TaskId): string {
  const token = crypto.randomBytes(24).toString('hex');
  runs.set(runId, { project, token, role, task, asked: 0 });
  return token;
}

/** The run ended: its pass is void, and anything it was still waiting for can no longer be used. */
export function closeRun(runId: string): void {
  const run = runs.get(runId);
  runs.delete(runId);
  if (!run || !projects) return;
  const project = run.project;
  let changed = false;
  for (const a of project.approvals ?? []) {
    if (a.runId !== runId) continue;
    if (a.status === 'pending') { Object.assign(a, { status: 'missed', decidedAt: new Date().toISOString(), note: 'The agent finished before an answer came.' }); changed = true; wake(a.id); }
    else if (a.status === 'once' && a.until && a.until > new Date().toISOString()) { a.until = new Date().toISOString(); changed = true; }
  }
  if (changed) projects.save(project);
}

function runFor(runId: string, token: string): OpenRun | undefined {
  const run = runs.get(runId);
  if (!run || token.length !== run.token.length) return undefined;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(run.token)) ? run : undefined;
}

const wake = (id: string) => {
  for (const resolve of waiting.get(id) ?? []) resolve();
  waiting.delete(id);
};

export interface Answer {
  id?: string;
  /** The site the question is about, as the harness understood it. */
  site?: string;
  status: Approval['status'];
  until?: string;
  /** While nobody has answered: until when the owner is waited for. */
  waitsUntil?: string;
  note?: string;
  /** The question could not be put to the owner as it was asked; the agent should ask again, properly. */
  again?: boolean;
}

const answerOf = (a: Approval): Answer => ({ id: a.id, site: a.site, status: a.status, until: a.until, waitsUntil: a.status === 'pending' ? a.waitsUntil : undefined, note: a.note });

/**
 * The site an agent named. Agents put words around it ("example.com (the feed)",
 * a whole address), so the first part that is a site name is taken. A part of
 * a longer phrase counts only if it has a dot in it: "Example Feed" names no site.
 */
export const siteOf = (input: string): string | undefined => {
  const whole = cleanHost(input);
  if (whole) return whole;
  for (const part of input.split(/[\s,;()<>"'`]+/)) {
    const host = cleanHost(part);
    if (host?.includes('.')) return host;
  }
  return undefined;
};
const tidy = (text: string, max: number) => redact(String(text ?? '')).replace(/\s+/g, ' ').trim().slice(0, max);

/** An agent asks to change something on a site. Answers at once where no person is needed; otherwise a card is put in front of the owner. */
export function ask(runId: string, token: string, input: { site: string; action: string; why: string }): Answer {
  const run = runFor(runId, token);
  if (!run || !projects) return { status: 'no', note: 'This agent is not known to the harness.' };
  const site = siteOf(String(input.site ?? ''));
  if (!site) return { status: 'no', again: true, note: 'That is not a site name. Give the name as it stands in the address bar, such as example.com, and nothing else.' };
  if (LOCAL.includes(site)) return { status: 'project', note: 'That is this computer. You may always change things here.' };
  const project = run.project;
  if (covers(project.changeHosts ?? [], site)) return { status: 'project' };
  const now = new Date().toISOString();
  const mine = (project.approvals ?? []).filter((a) => a.runId === runId && a.site === site);
  const open = mine.find((a) => a.status === 'pending' || (a.status === 'once' && a.until !== undefined && a.until > now));
  if (open) return answerOf(open);
  if (++run.asked > MAX_ASKS) return { status: 'no', note: 'You have asked many times in this run. Carry on with what you can do without changing anything on real sites.' };
  const approval: Approval = { id: `a${crypto.randomBytes(5).toString('hex')}`, at: now, runId, role: run.role, task: run.task, site, action: tidy(input.action, 400) || 'It did not say what.', why: tidy(input.why, 400), status: 'pending', waitsUntil: new Date(Date.now() + waitMs()).toISOString(), minutes: Math.max(1, Math.round(onceMs() / 60_000)) };
  project.approvals = [...(project.approvals ?? []), approval].slice(-60);
  projects.save(project);
  // The question ends on time whatever its agent does: an agent that stopped waiting must not leave a card behind that answers into nothing.
  setTimeout(() => expire(runId, approval.id), waitMs() + 1500).unref();
  return answerOf(approval);
}

function expire(runId: string, approvalId: string): void {
  const run = runs.get(runId);
  const a = run?.project.approvals?.find((x) => x.id === approvalId && x.runId === runId);
  if (!run || !projects || a?.status !== 'pending') return;
  Object.assign(a, { status: 'missed', decidedAt: new Date().toISOString() });
  projects.save(run.project);
  wake(a.id);
}

/** The answer as it stands, waiting up to `ms` for the owner if there is none yet. */
export async function wait(runId: string, token: string, approvalId: string, ms: number): Promise<Answer> {
  const run = runFor(runId, token);
  if (!run || !projects) return { status: 'no', note: 'This agent is not known to the harness.' };
  const find = () => run.project.approvals?.find((a) => a.id === approvalId && a.runId === runId);
  const first = find();
  if (!first) return { status: 'no', note: 'There is no such question.' };
  if (first.status !== 'pending') return answerOf(first);
  await new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); waiting.get(approvalId)?.delete(done); resolve(); };
    const timer = setTimeout(done, Math.max(0, ms));
    waiting.set(approvalId, (waiting.get(approvalId) ?? new Set()).add(done));
  });
  const now = find();
  return now ? answerOf(now) : { status: 'no', note: 'There is no such question.' };
}

/** Nobody answered in time, or the agent stopped waiting: it carries on without the step, and the owner can see that it was skipped. */
export function giveUp(runId: string, token: string, approvalId: string, stopped = false): Answer {
  const run = runFor(runId, token);
  if (!run || !projects) return { status: 'no' };
  const project = run.project;
  const a = project.approvals?.find((x) => x.id === approvalId && x.runId === runId);
  if (!a) return { status: 'no' };
  if (a.status === 'pending') {
    Object.assign(a, { status: 'missed', decidedAt: new Date().toISOString(), note: stopped ? 'The agent stopped waiting before an answer came.' : undefined });
    projects.save(project);
    wake(a.id);
  }
  return answerOf(a);
}

/** The owner's answer. */
export function decide(projectId: string, approvalId: string, decision: 'once' | 'project' | 'no', note = ''): Project {
  if (!projects) throw new Error('The harness is not ready.');
  // The question lives on the copy of the project its agent works on. Once that agent has finished, the saved project has it.
  const asking = [...runs.values()].find((r) => r.project.id === projectId && r.project.approvals?.some((x) => x.id === approvalId));
  const current = projects.load(projectId);
  const project = asking?.project ?? current;
  const a = project.approvals?.find((x) => x.id === approvalId);
  if (!a) throw new Error('That question is no longer there.');
  if (a.status !== 'pending') throw new Error(a.status === 'missed' ? 'The agent has already carried on without this step. It can be tried again by running the check again.' : 'This one has already been answered.');
  const now = Date.now();
  Object.assign(a, { status: decision, decidedAt: new Date(now).toISOString(), note: tidy(note, 400) || undefined, until: decision === 'once' ? new Date(now + onceMs()).toISOString() : undefined });
  if (decision === 'project') {
    // Unlocking a site is a decision about the project, so it also reaches the project as the rest of the harness sees it.
    for (const p of new Set([current, project])) p.changeHosts = [...new Set([...(p.changeHosts ?? []), a.site])];
    if (current !== project) projects.save(current);
  }
  projects.save(project);
  wake(a.id);
  return project;
}

/**
 * The guard on an agent's browser asks this for every request that would
 * change something on a site that was not open when the agent started. What is
 * let through under a one-time permission is written onto that permission.
 */
export function mayChange(runId: string, token: string, request: { host: string; method: string; path: string }): boolean {
  const run = runFor(runId, token);
  if (!run || !projects) return false;
  const host = String(request.host ?? '').toLowerCase();
  if (!host) return false;
  const project = run.project;
  if (covers(project.changeHosts ?? [], host)) return true;
  const now = new Date().toISOString();
  const a = (project.approvals ?? []).find((x) => x.runId === runId && x.status === 'once' && x.until !== undefined && x.until > now && covers([x.site], host));
  if (!a) return false;
  if ((a.sent?.length ?? 0) < 20) {
    a.sent = [...(a.sent ?? []), { at: now, method: String(request.method ?? '').slice(0, 10), path: `${host}${String(request.path ?? '').slice(0, 160)}` }];
    projects.save(project);
  }
  return true;
}

/** After a restart nobody is waiting any more: questions left open are marked as missed, so they are not shown as if an agent still stood behind them. */
export function sweep(project: Project): boolean {
  let changed = false;
  for (const a of project.approvals ?? []) {
    if (a.status === 'pending' && !runs.has(a.runId)) {
      Object.assign(a, { status: 'missed', decidedAt: new Date().toISOString(), note: 'The harness was restarted before an answer came.' });
      changed = true;
    }
  }
  return changed;
}

/** For the simulated agent and for tests: ask, and wait for the answer as the real tool does. */
export async function askAndWait(runId: string, token: string, input: { site: string; action: string; why: string }): Promise<Answer> {
  const first = ask(runId, token, input);
  if (first.status !== 'pending' || !first.id) return first;
  const answer = await wait(runId, token, first.id, waitMs());
  return answer.status === 'pending' ? giveUp(runId, token, first.id) : answer;
}

export const tokenOf = (runId: string): string | undefined => runs.get(runId)?.token;
