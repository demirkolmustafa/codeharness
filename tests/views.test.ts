import { describe, expect, it } from 'vitest';
import type { Run, Ticket } from '../src/shared/types.ts';
import { readable } from '../src/shared/readable.ts';
import { buildTimeline, duration, planShape, ticketSteps } from '../src/shared/views.ts';

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, title: id, description: '', acceptance: [], dependsOn: [], examples: ['E1'], allowedPaths: [`src/${id}/`], sensitive: false, discipline: 'backend', status: 'todo', attempts: 0, ...over });
const run = (id: string, task: Run['task'], start: number, end: number | undefined, over: Partial<Run> = {}): Run => ({ id, role: task === 'review' ? 'reviewer' : task === 'acceptance' ? 'tester' : 'backend', task, agent: 'mock', startedAt: new Date(start * 1000).toISOString(), endedAt: end === undefined ? undefined : new Date(end * 1000).toISOString(), status: end === undefined ? 'running' : 'ok', ...over });
const states = (t: Ticket, runs: Run[]) => ticketSteps(t, runs).map((s) => `${s.id}:${s.state}`).join(' ');

describe('long paragraphs from agents', () => {
  it('turns a paragraph of more than three sentences into points and leaves everything else alone', () => {
    const long = 'Checks passed on a clean copy of commit `43d90d75`. The module does what the ticket asks. The price is $0.0416 per million tokens. All 24 tests pass. Nothing blocks this ticket.';
    expect(readable(`${long}\n\nApproving merges this ticket.`)).toBe(`- Checks passed on a clean copy of commit \`43d90d75\`.\n- The module does what the ticket asks.\n- The price is $0.0416 per million tokens.\n- All 24 tests pass.\n- Nothing blocks this ticket.\n\nApproving merges this ticket.`);
    expect(readable('**Why:** One. Two. Three. Four.')).toBe('**Why:**\n\n- One.\n- Two.\n- Three.\n- Four.');
    for (const kept of ['Short one. And two.', '### Heading\n\n- a. b. c. d. e.', '```\nA. B. C. D. E.\n```', '| a | b |\n| - | - |\n| A. B. C. D. | x |']) expect(readable(kept)).toBe(kept);
  });
});

describe('the steps inside a ticket', () => {
  it('shows a ticket that has not started, and one with no examples', () => {
    expect(states(ticket('T1'), [])).toBe('tests:waiting build:waiting checks:waiting review:waiting approval:waiting merge:waiting');
    expect(states(ticket('T1', { examples: [] }), [])).toContain('tests:skipped');
  });

  it('shows a developer question as paused building, not as waiting for approval', () => {
    const t = ticket('T1', { status: 'awaiting_approval', acceptanceWritten: true, attempts: 3, checks: [{ name: 'test', command: 'x', ok: false, output: '' }] });
    const steps = ticketSteps(t, [], true);
    expect(steps.map((s) => `${s.id}:${s.state}`).join(' ')).toBe('tests:done build:current checks:waiting review:waiting approval:waiting merge:waiting');
    expect(steps.find((s) => s.state === 'current')!.doing).toBe('building is paused');
    expect(ticketSteps(t, []).find((s) => s.id === 'approval')!.doing).toBe('waiting for your approval');
  });

  it('follows a ticket through each step from recorded facts', () => {
    const t = ticket('T1', { status: 'in_progress' });
    expect(states(t, [run('a', 'acceptance', 0, undefined, { ticketId: 'T1' })])).toContain('tests:current build:waiting');
    t.acceptanceWritten = true;
    const built = [run('a', 'acceptance', 0, 5, { ticketId: 'T1' }), run('b', 'implement', 5, 20, { ticketId: 'T1' })];
    expect(states(t, built)).toContain('tests:done build:done checks:current'); // no agent running: the harness is checking
    t.checks = [{ name: 'test', command: 'x', ok: false, output: '' }];
    expect(states(t, built)).toContain('checks:current'); // still the active ticket; a repair follows
    t.checks = [{ name: 'test', command: 'x', ok: true, output: '' }];
    expect(states(t, [...built, run('c', 'review', 20, undefined, { ticketId: 'T1' })])).toContain('checks:done review:current');
    t.review = { verdict: 'approve', summary: '', findings: [] };
    t.status = 'awaiting_approval';
    expect(states(t, built)).toBe('tests:done build:done checks:done review:done approval:current merge:waiting');
    t.status = 'done';
    expect(states(t, built)).toBe('tests:done build:done checks:done review:done approval:done merge:done');
  });

  it('marks where a blocked ticket got stuck', () => {
    const t = ticket('T1', { status: 'blocked', acceptanceWritten: true, attempts: 2, checks: [{ name: 'test', command: 'x', ok: false, output: '' }] });
    expect(states(t, [run('b', 'fix', 5, 20, { ticketId: 'T1' })])).toBe('tests:done build:done checks:failed review:waiting approval:waiting merge:waiting');
  });
});

describe('the shape of a plan', () => {
  it('groups tickets by what must come first and finds the longest chain', () => {
    const plan = [ticket('T1'), ticket('T2', { dependsOn: ['T1'] }), ticket('T3', { dependsOn: ['T1'] }), ticket('T4', { dependsOn: ['T2', 'T3'] }), ticket('T5', { dependsOn: ['T4'] })];
    const s = planShape(plan);
    expect(s.levels.map((l) => l.map((t) => t.id))).toEqual([['T1'], ['T2', 'T3'], ['T4'], ['T5']]);
    expect(s.longestChain.length).toBe(4);
    expect(s.longestChain.at(-1)).toBe('T5');
    expect(s.widest).toBe(2);
    expect(s.problems).toEqual([]);
  });

  it('does not count tickets that share files as able to run together, and reports gaps in the plan', () => {
    const plan = [ticket('A', { allowedPaths: ['src/a.js', 'test/'] }), ticket('B', { allowedPaths: ['src/b.js', 'test/'], sensitive: true, examples: [] }), ticket('C', { dependsOn: ['Z'] })];
    const s = planShape(plan);
    expect(s.widest).toBe(2); // A and C; B shares the test folder with A
    expect(s.sharedFiles).toEqual([['A', 'B']]);
    expect(s.problems).toEqual(['C depends on Z, which is not in the plan.']);
    expect(s.withoutExamples).toEqual(['B']);
    expect(s.sensitive).toEqual(['B']);
  });

  it('survives a plan whose tickets depend on each other in a circle', () => {
    const s = planShape([ticket('A', { dependsOn: ['B'] }), ticket('B', { dependsOn: ['A'] })]);
    expect(s.problems.join(' ')).toMatch(/in a circle/);
  });
});

describe('the timeline of what actually ran', () => {
  it('puts runs on one axis, one row per ticket, and shows side-by-side work as overlapping', () => {
    const runs = [run('q', 'questions', 0, 60, { role: 'analyst' }), run('a', 'implement', 100, 200, { ticketId: 'T1' }), run('b', 'implement', 100, 250, { ticketId: 'T2' }), run('c', 'review', 200, 230, { ticketId: 'T1' })];
    const t = buildTimeline(runs, 0, 120);
    expect(t.rows.map((r) => r.label)).toEqual(['Define', 'Ticket T1', 'Ticket T2']);
    expect(t.breaks).toEqual([]);
    expect(t.activeSeconds).toBe(250);
    expect(t.agentSeconds).toBe(60 + 100 + 150 + 30); // more than the active time: two agents ran together
    const [t1, t2] = [t.rows[1]!, t.rows[2]!];
    expect(t1.bars[0]!.x).toBeCloseTo(t2.bars[0]!.x); // started together
    expect(t2.bars[0]!.w).toBeGreaterThan(t1.bars[0]!.w);
    expect(t1.bars[1]!.x).toBeCloseTo(0.8); // the review starts at second 200 of 250
  });

  it('cuts out long stretches where nothing ran and says how long they were', () => {
    const night = 10 * 3600;
    const t = buildTimeline([run('a', 'questions', 0, 100, { role: 'analyst' }), run('b', 'brief', 100 + night, 200 + night, { role: 'analyst' })], 0, 120);
    expect(t.breaks.length).toBe(1);
    expect(t.breaks[0]!.seconds).toBe(night);
    expect(t.activeSeconds).toBe(200);
    expect(t.elapsedSeconds).toBe(200 + night);
    const [first, second] = t.rows[0]!.bars;
    expect(first!.w).toBeGreaterThan(0.4); // the work fills the width; the night does not
    expect(second!.x).toBeGreaterThan(first!.x + first!.w);
  });

  it('draws a run that is still going up to now, and formats durations plainly', () => {
    const t = buildTimeline([run('a', 'implement', 0, undefined, { ticketId: 'T1' })], 90_000);
    expect(t.rows[0]!.bars[0]!.seconds).toBe(90);
    expect([duration(45), duration(150), duration(3900), duration(100_000)]).toEqual(['45s', '2m 30s', '1h 05m', '1d 4h']);
  });
});
