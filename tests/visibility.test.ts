import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, Run, Ticket } from '../src/shared/types.ts';
import { breakdown } from '../src/shared/views.ts';
import { loadProject } from '../src/server/core/store.ts';
import { askAdvisor, whenAdvised } from '../src/server/engine/advisor.ts';
import { createProject, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const at = (seconds: number) => new Date(1_800_000_000_000 + seconds * 1000).toISOString();
const run = (id: string, role: Run['role'], start: number, end: number, over: Partial<Run> = {}): Run => ({ id, role, task: 'implement', agent: 'mock', startedAt: at(start), endedAt: at(end), status: 'ok', ...over });
const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, title: `Ticket ${id}`, description: '', acceptance: [], dependsOn: [], examples: ['E1'], allowedPaths: [], sensitive: false, discipline: 'backend', status: 'done', attempts: 1, ...over });

async function finished(flags = ''): Promise<Project> {
  let p = await createProject({ name: 'Greeter', idea: `A greeting tool. ${flags}`, autonomy: 'autonomous', demo: true });
  await whenSettled(p.id);
  for (let i = 0; i < 8 && loadProject(p.id)!.status === 'awaiting_answers'; i++) {
    p = loadProject(p.id)!;
    await submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'yes'])), false);
    await whenSettled(p.id);
  }
  return loadProject(p.id)!;
}

describe('where the time and the money went', () => {
  it('splits the elapsed time into agents, waiting for the owner, blocked and the rest, and says why a ticket was expensive', () => {
    const b = breakdown({
      createdAt: at(0),
      status: 'done',
      runs: [
        run('a', 'analyst', 0, 100, { task: 'brief', usage: { inputTokens: 900, outputTokens: 100, costUsd: 0.5 } }),
        run('b', 'tester', 400, 450, { task: 'acceptance', ticketId: 'T1' }),
        run('c', 'backend', 450, 750, { ticketId: 'T1', usage: { inputTokens: 4000, outputTokens: 1000 }, reverted: ['docs/spec.md'] }),
        run('d', 'tester', 750, 800, { task: 'acceptance', ticketId: 'T1' }),
        run('e', 'frontend', 800, 850, { ticketId: 'T2' }),
      ],
      waits: [{ kind: 'awaiting_approval', from: at(100), to: at(400) }, { kind: 'failed', from: at(850), to: at(950) }],
      tickets: [
        ticket('T1', { attempts: 3, diagnosis: { cause: 'test', explanation: '', evidence: '', suggestion: '', at: at(700) }, attemptLog: [{ n: 1, at: at(500), task: 'first build', outcome: 'checks_failed', failed: [], error: '', tree: 'x', changed: [] }] }),
        ticket('T2'),
        ticket('T3'), // never ran
      ],
      ownerAnswers: [{ ticketId: 'T1', asked: 'q', answer: 'a' }],
    });
    expect(b.elapsedSeconds).toBe(950);
    expect([b.agentSeconds, b.ownerSeconds, b.blockedSeconds, b.otherSeconds]).toEqual([550, 300, 100, 0]);
    expect(b.tokens).toBe(6000);
    expect(b.costUsd).toBe(0.5);
    expect(b.byRole.map((r) => [r.role, r.runs, r.seconds])).toEqual([['backend', 1, 300], ['analyst', 1, 100], ['tester', 2, 100], ['frontend', 1, 50]]);
    expect(b.costly.map((t) => t.id)).toEqual(['T1', 'T2']);
    expect(b.costly[0]!.reasons).toEqual(['3 attempts', 'the checks failed 1 time(s)', 'its tests were written more than once', 'it got stuck (cause: the test)', 'it needed an answer from you', 'changes outside its permitted files were undone']);
    expect(b.costly[1]!.reasons).toEqual([]);
  });
});

describe('at the end of a project', () => {
  it('records when the team waited for the owner, and writes an account of how it went', async () => {
    const p = await finished();
    expect(p.status).toBe('done');
    // Every stop for the owner has a beginning and an end.
    expect(p.waits!.length).toBeGreaterThan(0);
    expect(p.waits!.every((w) => w.to && w.to >= w.from)).toBe(true);
    expect(p.waits!.every((w) => w.kind === 'awaiting_answers')).toBe(true); // autonomous: only the interviews stopped
    expect(p.retrospective).toMatchObject({ summary: 'A small greeting tool was built without serious trouble.', nextTime: ['Give the advisor your strongest model.'] });
    expect(p.lessons!.some((l) => l.source === 'the end-of-project review')).toBe(true);
    const doc = fs.readFileSync(path.join(p.workspace, 'docs/retrospective.md'), 'utf8');
    expect(doc).toMatch(/# How this project went[\s\S]*## Where it got stuck[\s\S]*## The record[\s\S]*Time from start to finish/);
    expect(p.runs.filter((r) => r.task === 'retrospective')).toHaveLength(1);
  });
});

describe('the pictures for the owner', () => {
  it('draws the architecture and the screens once the architecture is decided, and drops lines that lead nowhere', async () => {
    const p = await finished();
    const map = p.archMap!;
    expect(map.nodes.map((n) => [n.id, n.layer])).toEqual([['person', 'people'], ['command', 'screens'], ['greeter', 'logic'], ['ghost', 'data']]);
    expect(map.links).toEqual([{ from: 'person', to: 'command', label: 'a name' }, { from: 'command', to: 'greeter', label: 'the name' }]); // the one to a box that does not exist is gone
    expect(map.walkthroughs[0]!.steps.map((s) => s.node)).toEqual(['person', 'command', 'greeter']);
    expect(map.decisions[0]).toMatchObject({ node: 'greeter', lockIn: 'None.' });
    expect(p.sketches!.screens.map((s) => s.id)).toEqual(['ask', 'result']);
    expect(p.sketches!.flows).toHaveLength(2);
    // Each picture is one read-only run, made during the Architect stage.
    const tasks = p.runs.map((r) => r.task);
    expect(tasks.filter((t) => t === 'arch_map' || t === 'ux_screens')).toEqual(['ux_screens', 'arch_map']);
    expect(tasks.indexOf('arch_map')).toBeLessThan(tasks.indexOf('plan'));
    expect(p.runs.filter((r) => r.task === 'arch_map' || r.task === 'ux_screens').every((r) => (r.reverted ?? []).length === 0)).toBe(true);
  });
});

describe('pictures of the real product', () => {
  it('takes them from the version that passed, for tickets a person will see, when the project says how', async () => {
    const { screensDir } = await import('../src/server/core/store.ts');
    const p = await finished('[demo:screens]');
    const seen = p.tickets.filter((t) => t.screens?.length);
    expect(seen.map((t) => [t.discipline, t.screens])).toEqual([['frontend', ['01-greeting.png']]]); // only picture files, only frontend tickets
    expect(fs.readFileSync(path.join(screensDir(p.id, seen[0]!.id), '01-greeting.png'), 'utf8')).toBe('demo-picture');
    expect(p.tickets.filter((t) => t.discipline !== 'frontend').every((t) => t.screens === undefined)).toBe(true);
  });

  it('carries on without pictures when they cannot be taken, and says why', async () => {
    const p = await finished('[demo:badscreens]');
    expect(p.status).toBe('done');
    const t = p.tickets.find((x) => x.discipline === 'frontend')!;
    expect(t.screens).toBeUndefined();
    expect(t.warnings!.join(' ')).toMatch(/Pictures of the product could not be taken for this ticket\. The command that takes them failed: Error: no browser here/);
  });

  it('has none, and no warning, for a project that does not provide a way to take them', async () => {
    const p = await finished();
    expect(p.tickets.every((t) => t.screens === undefined && !(t.warnings ?? []).some((w) => w.startsWith('Pictures')))).toBe(true);
  });
});

describe('the council', () => {
  it('asks three other viewpoints on different roles before the advisor answers, only when asked to', async () => {
    const p = await finished();
    askAdvisor(p.id, 'Should I rebuild this as a web app?', true);
    await whenAdvised(p.id);
    let q = loadProject(p.id)!;
    const answer = q.advisor!.at(-1)!;
    expect(answer.voices!.map((v) => v.voice)).toEqual(['sceptic', 'pragmatist', 'critic']);
    const voiceRuns = q.runs.filter((r) => r.task === 'council_voice');
    expect(voiceRuns.map((r) => [r.role, r.label])).toEqual([['reviewer', 'the sceptic'], ['planner', 'the pragmatist'], ['security', 'the critic']]);
    expect(q.runs.at(-1)).toMatchObject({ role: 'advisor', task: 'advise' });

    askAdvisor(p.id, 'And a small question?');
    await whenAdvised(p.id);
    q = loadProject(p.id)!;
    expect(q.advisor!.at(-1)!.voices).toBeUndefined();
    expect(q.runs.filter((r) => r.task === 'council_voice')).toHaveLength(3);
  });
});
