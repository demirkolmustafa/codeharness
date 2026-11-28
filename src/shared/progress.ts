import type { Example, Project, Ticket } from './types.ts';

// Progress figures for the dashboard. Everything here is derived from recorded
// facts (ticket status, check results), never from an agent's own claim.

export type ExampleState = 'passed' | 'failed' | 'not_verified';

export interface Counts {
  total: number;
  done: number;
  active: number; // in progress or waiting for approval
  blocked: number;
  todo: number;
}

export interface PackageProgress extends Counts {
  name: string;
  status: 'completed' | 'in_progress' | 'blocked' | 'not_started';
  tickets: Ticket[];
}

export interface Progress {
  definitions: { name: string; done: boolean }[];
  tickets: Counts;
  packages: PackageProgress[];
  examples: { total: number; passed: number; failed: number; notVerified: number; states: Record<string, ExampleState> };
  effort: { runs: number; failedRuns: number; seconds: number; tokens: number; reworkedTickets: number };
}

function count(tickets: Ticket[]): Counts {
  const is = (...s: Ticket['status'][]) => tickets.filter((t) => s.includes(t.status)).length;
  return { total: tickets.length, done: is('done'), active: is('in_progress', 'awaiting_approval'), blocked: is('blocked'), todo: is('todo') };
}

/**
 * An example counts as passed only when its ticket is merged and a line in the
 * acceptance test output shows that example passing. Where no per-example
 * record exists (older projects), it falls back to the acceptance command's
 * overall result for the ticket.
 */
export function exampleState(example: Example, tickets: Ticket[]): ExampleState {
  const ticket = tickets.find((t) => t.examples.includes(example.id));
  // Best evidence: the line in the acceptance output that names this example.
  const seen = ticket?.exampleResults?.[example.id];
  if (ticket && seen) {
    if (seen.state === 'failed') return 'failed';
    return seen.state === 'passed' && ticket.status === 'done' ? 'passed' : 'not_verified';
  }
  const acceptance = ticket?.checks?.find((c) => c.name === 'acceptance');
  if (!ticket || !acceptance) return 'not_verified';
  if (!acceptance.ok) return 'failed';
  return ticket.status === 'done' ? 'passed' : 'not_verified';
}

export function computeProgress(project: Project): Progress {
  const stageOrder = ['discover', 'spec', 'ideas', 'architecture', 'plan', 'build', 'improve', 'verify', 'security', 'document', 'done'];
  const reached = stageOrder.indexOf(project.stage);
  const definitions = [
    { name: 'Product brief', stage: 'discover' },
    { name: 'Specification', stage: 'ideas' }, // approved at the end of the ideas step
    { name: 'Architecture', stage: 'architecture' },
    { name: 'Ticket plan', stage: 'plan' },
  ].map((d) => ({ name: d.name, done: reached > stageOrder.indexOf(d.stage) }));

  const groups = new Map<string, Ticket[]>();
  for (const t of project.tickets) {
    const name = t.module?.trim() || 'General';
    groups.set(name, [...(groups.get(name) ?? []), t]);
  }
  const packages: PackageProgress[] = [...groups.entries()].map(([name, tickets]) => {
    const c = count(tickets);
    // "Blocked" only when nothing else in the package can move; otherwise it is in progress with a blocked count.
    const status = c.done === c.total ? 'completed' : c.blocked > 0 && c.active === 0 && c.todo === 0 ? 'blocked' : c.done + c.active + c.blocked > 0 ? 'in_progress' : 'not_started';
    return { name, tickets, status, ...c };
  });

  const states = Object.fromEntries(project.examples.map((e) => [e.id, exampleState(e, project.tickets)]));
  const tally = (s: ExampleState) => Object.values(states).filter((x) => x === s).length;

  const seconds = project.runs.reduce((sum, r) => sum + (r.endedAt ? (new Date(r.endedAt).getTime() - new Date(r.startedAt).getTime()) / 1000 : 0), 0);
  return {
    definitions,
    tickets: count(project.tickets),
    packages,
    examples: { total: project.examples.length, passed: tally('passed'), failed: tally('failed'), notVerified: tally('not_verified'), states },
    effort: {
      runs: project.runs.length,
      failedRuns: project.runs.filter((r) => r.status === 'error').length,
      seconds,
      tokens: project.runs.reduce((sum, r) => sum + (r.usage?.inputTokens ?? 0) + (r.usage?.outputTokens ?? 0), 0),
      reworkedTickets: project.tickets.filter((t) => t.attempts > 1).length,
    },
  };
}
