import { pathsOverlap } from './paths.ts';
import { ROLE_INFO } from './pipeline.ts';
import type { Project, Run, Ticket, Wait } from './types.ts';

// Three read-only views of a project, all derived from recorded facts:
// where each ticket is in its own steps, how the plan hangs together, and
// what actually ran when. Nothing here is an estimate.

// ---------- 1. the steps inside one ticket ----------

export type StepState = 'done' | 'current' | 'failed' | 'waiting' | 'skipped';
export interface TicketStep {
  id: 'tests' | 'build' | 'checks' | 'review' | 'approval' | 'merge';
  label: string;
  state: StepState;
  /** What is going on, for the tooltip. */
  note: string;
  /** The step said as something happening now: "being built", not "built". */
  doing: string;
}

/** Where a ticket is among the steps every ticket goes through. */
/** `asking`: the developer has stopped to ask the product owner something, so the wait is a question, not an approval of finished work. */
export function ticketSteps(ticket: Ticket, runs: Run[], asking = false): TicketStep[] {
  const mine = runs.filter((r) => r.ticketId === ticket.id);
  const running = mine.find((r) => r.status === 'running');
  const runningStep = running ? (running.task === 'acceptance' ? 'tests' : running.task === 'review' ? 'review' : 'build') : undefined;
  const done = ticket.status === 'done';
  const built = mine.some((r) => ['implement', 'fix', 'refactor'].includes(r.task) && r.status === 'ok');
  const checksRan = (ticket.checks?.length ?? 0) > 0;
  const checksOk = checksRan && ticket.checks!.every((c) => c.ok);
  const reviewed = ticket.review !== undefined;
  const reviewOk = reviewed && !(ticket.review!.verdict === 'changes' && ticket.review!.findings.some((f) => f.severity !== 'minor'));
  // Checks are run by the harness itself, so there is no agent run to see: it is "checking" when the ticket is active, built, and no agent is running.
  const checking = ticket.status === 'in_progress' && !running && built && !(checksOk && reviewed);

  const steps: TicketStep[] = [
    {
      id: 'tests',
      label: 'Tests written',
      doing: 'the tests are being written',
      state: ticket.examples.length === 0 ? 'skipped' : runningStep === 'tests' ? 'current' : ticket.acceptanceWritten ? 'done' : 'waiting',
      note: ticket.examples.length === 0 ? 'This ticket has no examples, so no acceptance tests are written for it.' : 'A QA engineer writes the acceptance tests before any code.',
    },
    {
      id: 'build',
      label: 'Built',
      doing: asking ? 'building is paused' : 'being built',
      state: runningStep === 'build' || (asking && !done) ? 'current' : built || done ? 'done' : 'waiting',
      note: asking ? 'The developer has a question for you. Answer it in the yellow box at the top of the page.' : `${ticket.attempts} attempt(s) so far.`,
    },
    {
      id: 'checks',
      label: 'Checked',
      doing: 'the checks are running',
      state: checking ? 'current' : done || checksOk ? 'done' : checksRan && runningStep !== 'build' ? 'failed' : 'waiting',
      note: checksRan ? ticket.checks!.map((c) => `${c.name}: ${c.ok ? 'passed' : 'failed'}`).join(', ') : 'The project\'s own checks, run on a clean copy.',
    },
    {
      id: 'review',
      label: 'Reviewed',
      doing: 'being reviewed',
      state: runningStep === 'review' ? 'current' : done || (reviewed && reviewOk && checksOk) ? 'done' : reviewed && !reviewOk && runningStep !== 'build' ? 'failed' : 'waiting',
      note: reviewed ? `Verdict: ${ticket.review!.verdict}. ${ticket.review!.summary}` : 'A different agent reads the change.',
    },
    {
      id: 'approval',
      label: 'Approved',
      doing: 'waiting for your approval',
      state: done ? 'done' : ticket.status === 'awaiting_approval' && !asking ? 'current' : 'waiting',
      note: ticket.status === 'awaiting_approval' && !asking ? 'Approve or ask for changes in the yellow box at the top of the page.' : 'Your approval, where the autonomy level or a hard stop requires it.',
    },
    { id: 'merge', label: 'Merged', doing: 'being merged', state: done ? 'done' : 'waiting', note: done ? 'In the main branch.' : 'Goes into the main branch once approved.' },
  ];
  if (asking) for (const s of steps) if ((s.id === 'checks' || s.id === 'review') && s.state !== 'done') s.state = 'waiting';
  if (ticket.status === 'blocked') {
    const stuck = steps.find((s) => s.state === 'failed') ?? steps.find((s) => s.state !== 'done' && s.state !== 'skipped');
    if (stuck) stuck.state = 'failed';
  }
  return steps;
}

// ---------- 2. the shape of the plan ----------

export interface PlanShape {
  /** Tickets grouped by how many tickets must finish before them. Tickets in one group do not depend on each other. */
  levels: Ticket[][];
  /** The longest run of tickets that must happen one after another. */
  longestChain: string[];
  /** The most tickets that could be built at the same time, counting only tickets that share no files. */
  widest: number;
  /** Pairs in the same group that cannot be built together because they may touch the same files. */
  sharedFiles: [string, string][];
  /** Tickets that depend on something that is not in the plan, or on each other in a circle. */
  problems: string[];
  withoutExamples: string[];
  sensitive: string[];
}

export function planShape(tickets: Ticket[]): PlanShape {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const level = new Map<string, number>();
  const chain = new Map<string, string[]>();
  const problems: string[] = [];
  const visit = (t: Ticket, trail: string[]): number => {
    if (level.has(t.id)) return level.get(t.id)!;
    if (trail.includes(t.id)) {
      problems.push(`${[...trail.slice(trail.indexOf(t.id)), t.id].join(' → ')} depend on each other in a circle.`);
      return 0;
    }
    let best = -1;
    let bestChain: string[] = [];
    for (const d of t.dependsOn) {
      const dep = byId.get(d);
      if (!dep) {
        problems.push(`${t.id} depends on ${d}, which is not in the plan.`);
        continue;
      }
      const l = visit(dep, [...trail, t.id]);
      if (l > best) {
        best = l;
        bestChain = chain.get(dep.id) ?? [];
      }
    }
    level.set(t.id, best + 1);
    chain.set(t.id, [...bestChain, t.id]);
    return best + 1;
  };
  for (const t of tickets) visit(t, []);

  const levels: Ticket[][] = [];
  for (const t of tickets) (levels[level.get(t.id) ?? 0] ??= []).push(t);
  const sharedFiles: [string, string][] = [];
  let widest = 0;
  for (const group of levels) {
    if (!group) continue;
    // How many of this group can really run together: pick greedily, skipping any that share files with one already picked.
    const together: Ticket[] = [];
    for (const t of group) {
      const clash = together.find((o) => pathsOverlap(o.allowedPaths, t.allowedPaths));
      if (clash) sharedFiles.push([clash.id, t.id]);
      else together.push(t);
    }
    widest = Math.max(widest, together.length);
  }
  const longestChain = [...chain.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  return {
    levels: levels.filter(Boolean),
    longestChain,
    widest,
    sharedFiles,
    problems: [...new Set(problems)],
    withoutExamples: tickets.filter((t) => t.kind !== 'refactor' && t.examples.length === 0).map((t) => t.id),
    sensitive: tickets.filter((t) => t.sensitive).map((t) => t.id),
  };
}

// ---------- 3. what actually ran, and when ----------

export interface TimelineBar {
  /** Position and width as a share of the whole width, 0 to 1. */
  x: number;
  w: number;
  run: Run;
  seconds: number;
}
export interface TimelineRow {
  label: string;
  /** A ticket id, or undefined for work that belongs to a stage. */
  ticketId?: string;
  bars: TimelineBar[];
  seconds: number;
}
export interface Timeline {
  rows: TimelineRow[];
  /** Positions (0 to 1) where a stretch with nothing running was cut out, and how long it was. */
  breaks: { x: number; seconds: number }[];
  /** Seconds during which at least one agent was running. */
  activeSeconds: number;
  /** Seconds of agent work added up; more than activeSeconds when agents ran side by side. */
  agentSeconds: number;
  /** Seconds from the first start to the last end, including waiting for the owner. */
  elapsedSeconds: number;
}

const GROUP_ORDER = ['Define', 'Build', 'Test', 'Secure', 'Document'];

/**
 * Lay out every agent run on a time axis. Stretches where nothing ran (the
 * project waiting for its owner, usually) are cut down to a sliver and marked,
 * otherwise an evening's pause would squash all the work into a corner.
 */
export function buildTimeline(runs: Run[], now = Date.now(), gapSeconds = 120): Timeline {
  const spans = runs.map((run) => ({ run, start: new Date(run.startedAt).getTime(), end: run.endedAt ? new Date(run.endedAt).getTime() : now })).filter((s) => s.end >= s.start).sort((a, b) => a.start - b.start);
  if (spans.length === 0) return { rows: [], breaks: [], activeSeconds: 0, agentSeconds: 0, elapsedSeconds: 0 };

  // Merge all runs into stretches of continuous activity.
  const busy: { start: number; end: number }[] = [];
  for (const s of spans) {
    const last = busy.at(-1);
    if (last && s.start <= last.end + gapSeconds * 1000) last.end = Math.max(last.end, s.end);
    else busy.push({ start: s.start, end: s.end });
  }
  const active = busy.reduce((sum, b) => sum + (b.end - b.start), 0) || 1;
  const sliver = busy.length > 1 ? Math.min(0.03, 0.25 / (busy.length - 1)) : 0; // share of the width each cut takes
  const scale = (1 - sliver * (busy.length - 1)) / active;
  const offsets: number[] = [];
  let cursor = 0;
  const breaks: Timeline['breaks'] = [];
  busy.forEach((b, i) => {
    offsets.push(cursor);
    cursor += (b.end - b.start) * scale;
    if (i < busy.length - 1) {
      breaks.push({ x: cursor + sliver / 2, seconds: Math.round((busy[i + 1]!.start - b.end) / 1000) });
      cursor += sliver;
    }
  });
  const place = (t: number) => {
    const i = Math.max(0, busy.findIndex((b) => t <= b.end));
    const b = busy[i === -1 ? busy.length - 1 : i]!;
    return offsets[busy.indexOf(b)]! + (Math.min(Math.max(t, b.start), b.end) - b.start) * scale;
  };

  const rows = new Map<string, TimelineRow>();
  for (const s of spans) {
    const key = s.run.ticketId ? `t:${s.run.ticketId}` : `g:${ROLE_INFO[s.run.role]?.group ?? 'Other'}`;
    const row = rows.get(key) ?? { label: s.run.ticketId ? `Ticket ${s.run.ticketId}` : (ROLE_INFO[s.run.role]?.group ?? 'Other'), ticketId: s.run.ticketId, bars: [], seconds: 0 };
    const seconds = Math.round((s.end - s.start) / 1000);
    row.bars.push({ x: place(s.start), w: Math.max(0.004, place(s.end) - place(s.start)), run: s.run, seconds });
    row.seconds += seconds;
    rows.set(key, row);
  }
  const first = (r: TimelineRow) => Math.min(...r.bars.map((b) => b.x));
  const ordered = [...rows.values()].sort((a, b) => {
    // Stage work in pipeline order, tickets in the order they started.
    if (!a.ticketId && !b.ticketId) return GROUP_ORDER.indexOf(a.label) - GROUP_ORDER.indexOf(b.label);
    return first(a) - first(b);
  });
  return {
    rows: ordered,
    breaks,
    activeSeconds: Math.round(active / 1000),
    agentSeconds: spans.reduce((sum, s) => sum + Math.round((s.end - s.start) / 1000), 0),
    elapsedSeconds: Math.round((Math.max(...spans.map((s) => s.end)) - spans[0]!.start) / 1000),
  };
}

export function duration(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, '0')}s`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ${String(Math.round((seconds % 3600) / 60)).padStart(2, '0')}m`;
  return `${Math.floor(seconds / 86_400)}d ${Math.round((seconds % 86_400) / 3600)}h`;
}

// ---------- 4. where the time and the money went ----------

export interface Breakdown {
  elapsedSeconds: number;
  /** Waiting for the owner to approve or answer. */
  ownerSeconds: number;
  /** Stopped with a problem until someone pressed Retry. */
  blockedSeconds: number;
  /** At least one agent working. */
  agentSeconds: number;
  /** Everything else: the harness running checks, merging, starting tools. */
  otherSeconds: number;
  tokens: number;
  costUsd: number;
  byRole: { role: string; runs: number; seconds: number; tokens: number; costUsd: number }[];
  /** The most expensive tickets, with why. */
  costly: { id: string; title: string; seconds: number; tokens: number; attempts: number; runs: number; reasons: string[] }[];
}

const secs = (from: string, to: string | undefined, now: number) => Math.max(0, ((to ? new Date(to).getTime() : now) - new Date(from).getTime()) / 1000);

export function breakdown(project: Pick<Project, 'runs' | 'tickets' | 'waits' | 'createdAt' | 'status' | 'ownerAnswers'>, now = Date.now()): Breakdown {
  const runs = project.runs;
  const lastEnd = Math.max(new Date(project.createdAt).getTime(), ...runs.map((r) => new Date(r.endedAt ?? r.startedAt).getTime()), ...(project.waits ?? []).map((w) => new Date(w.to ?? w.from).getTime()));
  const end = project.status === 'done' ? lastEnd : now;
  const elapsedSeconds = Math.max(0, (end - new Date(project.createdAt).getTime()) / 1000);
  const waits = project.waits ?? [];
  const ownerSeconds = waits.filter((w) => w.kind !== 'failed').reduce((s, w) => s + secs(w.from, w.to, end), 0);
  const blockedSeconds = waits.filter((w) => w.kind === 'failed').reduce((s, w) => s + secs(w.from, w.to, end), 0);
  // An agent can still be finishing as a stop for the owner begins; the shares must not add up to more than the whole.
  const agentSeconds = Math.max(0, Math.min(buildTimeline(runs, end).activeSeconds, elapsedSeconds - ownerSeconds - blockedSeconds));
  const tok = (r: Run) => (r.usage?.inputTokens ?? 0) + (r.usage?.outputTokens ?? 0);
  const roles = new Map<string, Breakdown['byRole'][number]>();
  for (const r of runs) {
    const row = roles.get(r.role) ?? { role: r.role, runs: 0, seconds: 0, tokens: 0, costUsd: 0 };
    row.runs++;
    row.seconds += secs(r.startedAt, r.endedAt, end);
    row.tokens += tok(r);
    row.costUsd += r.usage?.costUsd ?? 0;
    roles.set(r.role, row);
  }
  const costly = project.tickets
    .map((t) => {
      const mine = runs.filter((r) => r.ticketId === t.id);
      const log = t.attemptLog ?? [];
      const reasons = [
        t.attempts > 1 ? `${t.attempts} attempts` : '',
        log.filter((a) => a.outcome === 'checks_failed').length ? `the checks failed ${log.filter((a) => a.outcome === 'checks_failed').length} time(s)` : '',
        log.filter((a) => a.outcome === 'review_changes').length ? `a reviewer sent it back ${log.filter((a) => a.outcome === 'review_changes').length} time(s)` : '',
        mine.filter((r) => r.task === 'acceptance').length > 1 ? 'its tests were written more than once' : '',
        t.diagnosis ? `it got stuck (cause: ${t.diagnosis.cause === 'unknown' ? 'not established' : `the ${t.diagnosis.cause}`})` : '',
        (project.ownerAnswers ?? []).filter((a) => a.ticketId === t.id).length ? 'it needed an answer from you' : '',
        mine.some((r) => (r.reverted ?? []).length > 0) ? 'changes outside its permitted files were undone' : '',
      ].filter(Boolean);
      return { id: t.id, title: t.title, seconds: mine.reduce((s, r) => s + secs(r.startedAt, r.endedAt, end), 0), tokens: mine.reduce((s, r) => s + tok(r), 0), attempts: t.attempts, runs: mine.length, reasons };
    })
    .filter((t) => t.runs > 0)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 3);
  return {
    elapsedSeconds,
    ownerSeconds,
    blockedSeconds,
    agentSeconds,
    otherSeconds: Math.max(0, elapsedSeconds - ownerSeconds - blockedSeconds - agentSeconds),
    tokens: runs.reduce((s, r) => s + tok(r), 0),
    costUsd: runs.reduce((s, r) => s + (r.usage?.costUsd ?? 0), 0),
    byRole: [...roles.values()].sort((a, b) => b.seconds - a.seconds),
    costly,
  };
}

/** Why the owner was needed, for stops recorded before the harness wrote the reason down. */
const whyOf = (w: Wait): NonNullable<Wait['why']> => w.why ?? (w.kind === 'failed' ? 'blocked' : w.kind === 'awaiting_answers' ? 'questions' : 'approval');
const UNPLANNED: ReadonlySet<string> = new Set(['asked', 'stopped', 'blocked']);

export interface StepIn {
  at: string;
  why: NonNullable<Wait['why']>;
  planned: boolean;
  what: string;
  ticketId?: string;
  seconds: number;
  sentBack: boolean;
}

export interface StepIns {
  /** Times the owner was needed in a way the process calls for: approvals they chose to give, and the interview. */
  planned: number;
  /** Times the owner had to come to the rescue: the team asked, the harness would not decide alone, or the work was blocked. */
  unplanned: number;
  by: Record<NonNullable<Wait['why']>, number>;
  /** Approvals the owner answered with "request changes". */
  sentBack: number;
  /** Blocks the team got out of by itself, without the owner. Not counted as step-ins. */
  selfRepaired: number;
  ticketsDone: number;
  /** Finished tickets that went from the plan to the main version without the owner being needed for them at all. */
  ticketsUntouched: number;
  /** True when some stops were recorded before reasons were kept, so a few unplanned ones may be counted as planned. */
  approximate: boolean;
  events: StepIn[];
}

/** How often the owner had to step in, and whether each time was part of the plan or a rescue. */
export function stepIns(project: Pick<Project, 'waits' | 'tickets'>, now = Date.now()): StepIns {
  const all = project.waits ?? [];
  const waits = all.filter((w) => !w.self);
  const events: StepIn[] = waits.map((w) => {
    const why = whyOf(w);
    return { at: w.from, why, planned: !UNPLANNED.has(why), what: w.what ?? (why === 'blocked' ? 'The work was blocked.' : why === 'questions' ? 'Questions for you' : 'An approval'), ticketId: w.ticketId, seconds: secs(w.from, w.to, now), sentBack: w.outcome === 'changes' };
  });
  const by = { approval: 0, questions: 0, asked: 0, stopped: 0, blocked: 0 };
  for (const e of events) by[e.why]++;
  const done = project.tickets.filter((t) => t.status === 'done');
  const touched = new Set(events.map((e) => e.ticketId).filter(Boolean));
  return {
    planned: by.approval + by.questions,
    unplanned: by.asked + by.stopped + by.blocked,
    by,
    sentBack: events.filter((e) => e.sentBack).length,
    selfRepaired: all.length - waits.length,
    ticketsDone: done.length,
    ticketsUntouched: done.filter((t) => !touched.has(t.id)).length,
    approximate: waits.some((w) => w.why === undefined && w.kind === 'awaiting_approval'),
    events,
  };
}

/** The same count across every project, week by week (weeks start on Monday), newest last. */
export function stepInsByWeek(projects: Pick<Project, 'waits' | 'tickets'>[], weeks = 6, now = Date.now()): { from: string; planned: number; unplanned: number }[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const out = Array.from({ length: weeks }, (_, i) => {
    const from = new Date(start);
    from.setDate(from.getDate() - 7 * (weeks - 1 - i));
    return { from: from.toISOString(), planned: 0, unplanned: 0 };
  });
  for (const e of projects.flatMap((p) => stepIns(p, now).events)) {
    const t = new Date(e.at).getTime();
    const slot = out.findLast((w) => new Date(w.from).getTime() <= t);
    if (slot && t < new Date(out.at(-1)!.from).getTime() + 7 * 86_400_000) slot[e.planned ? 'planned' : 'unplanned']++;
  }
  return out;
}
