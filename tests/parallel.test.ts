import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project, Run, Settings, Ticket } from '../src/shared/types.ts';
import { ROLES } from '../src/shared/types.ts';
import { defaultSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { pathsOverlap } from '../src/server/engine/git.ts';
import { createProject, decideGate, pickWave, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
const git = (ws: string, ...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8' });

async function drive(id: string): Promise<Project> {
  await whenSettled(id);
  let p = reload(id);
  while (p.status === 'awaiting_answers') {
    submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    await whenSettled(id);
    p = reload(id);
  }
  return p;
}

const overlap = (a: Run, b: Run) => a.startedAt < (b.endedAt ?? '') && b.startedAt < (a.endedAt ?? '');

/** Every role on the simulated agent, with two interchangeable accounts. */
function settings(parallelAgents: number): Settings {
  const s = defaultSettings();
  s.parallelAgents = parallelAgents;
  s.profiles = [
    { id: 'one', label: 'Account one', agent: 'mock', env: {} },
    { id: 'two', label: 'Account two', agent: 'mock', env: {} },
  ];
  for (const role of ROLES) {
    s.roles[role] = { agent: 'mock', model: '', profile: 'one' };
    s.fallbacks[role] = [{ agent: 'mock', model: '', profile: 'two' }];
  }
  return s;
}

const ticket = (id: string, allowedPaths: string[], dependsOn: string[] = [], status: Ticket['status'] = 'todo'): Ticket => ({ id, title: id, description: '', acceptance: [], dependsOn, examples: [], allowedPaths, sensitive: false, discipline: 'backend', status, attempts: 0 });

describe('choosing what can be built side by side', () => {
  it('knows when two sets of paths could touch the same file', () => {
    expect(pathsOverlap(['src/a.js'], ['src/b.js'])).toBe(false);
    expect(pathsOverlap(['src/a.js', 'test/'], ['src/b.js', 'test/'])).toBe(true);
    expect(pathsOverlap(['src/'], ['src/billing/x.js'])).toBe(true);
    expect(pathsOverlap(['src/billing/'], ['src/login/'])).toBe(false);
    expect(pathsOverlap(['package.json'], ['package.json'])).toBe(true);
  });

  it('picks only tickets that are ready and do not share files, up to the limit', () => {
    const tickets = [ticket('A', ['src/a/']), ticket('B', ['src/b/']), ticket('C', ['src/a/x.js']), ticket('D', ['src/d/'], ['A']), ticket('E', ['src/e/'])];
    expect(pickWave(tickets, 4).map((t) => t.id)).toEqual(['A', 'B', 'E']); // C shares files with A; D waits for A
    expect(pickWave(tickets, 2).map((t) => t.id)).toEqual(['A', 'B']);
    expect(pickWave(tickets, 1).map((t) => t.id)).toEqual(['A']);
    tickets[0]!.status = 'done';
    expect(pickWave(tickets, 4).map((t) => t.id)).toEqual(['B', 'C', 'D', 'E']);
  });
});

describe('several agents at once', () => {
  beforeAll(() => { process.env.CODEHARNESS_MOCK_DELAY_MS = '120'; });
  afterAll(() => { process.env.CODEHARNESS_MOCK_DELAY_MS = '0'; });

  it('builds independent tickets side by side on separate accounts, merges one at a time, and tests in parallel', async () => {
    saveSettings(settings(3));
    const created = await createProject({ name: 'Parallel', idea: 'x [demo:parallel]', autonomy: 'autonomous', demo: false });
    const p = await drive(created.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.tickets.map((t) => `${t.id}:${t.status}`)).toEqual(['T1:done', 'P1:done', 'T2:done']);

    const of = (id: string) => p.runs.filter((r) => r.ticketId === id);
    const dev = (id: string) => of(id).find((r) => r.task === 'implement')!;
    // Some run for T1 was in progress while some run for P1 was: the two tickets were being built at the same time.
    const together = of('T1').flatMap((a) => of('P1').filter((b) => overlap(a, b)).map((b) => [a, b] as const));
    expect(together.length, 'T1 and P1 were built at the same time').toBeGreaterThan(0);
    // With two accounts, the two builders never share one. (Reviews can add a third agent, which then has to share.)
    const building = together.filter(([a, b]) => [a, b].every((r) => r.task === 'acceptance' || r.task === 'implement'));
    expect(building.length).toBeGreaterThan(0);
    expect(building.every(([a, b]) => a.profile !== b.profile), 'agents building at the same time used different accounts').toBe(true);
    expect(dev('T2').startedAt > dev('T1').endedAt!, 'T2 waited for the ticket it depends on').toBe(true);

    // Merging is one at a time: P1 was checked again on top of T1 before it went in.
    const [t1, p1] = [p.tickets[0]!, p.tickets[1]!];
    expect(p1.evidence!.baseSha).not.toBe(t1.evidence!.baseSha);
    expect(git(p.workspace, 'merge-base', '--is-ancestor', t1.evidence!.candidateSha, p1.evidence!.candidateSha)).toBe('');
    for (const f of ['src/greet.js', 'src/farewell.js', 'src/cli.js']) expect(fs.existsSync(path.join(p.workspace, f)), f).toBe(true);
    expect(p.integration?.every((c) => c.ok)).toBe(true);

    const testers = p.runs.filter((r) => r.task === 'persona_test' || r.task === 'ux_test');
    expect(testers.length).toBe(6);
    expect(testers.some((a) => testers.some((b) => a !== b && overlap(a, b))), 'testers ran side by side').toBe(true);

    // Nothing is left behind: the project folder is clean, on main, and the working copies are gone.
    expect(git(p.workspace, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(git(p.workspace, 'status', '--porcelain').trim()).toBe('');
    expect(git(p.workspace, 'worktree', 'list').trim().split('\n').length).toBe(1);
  });

  it('queues the approvals when several tickets finish together', async () => {
    saveSettings(settings(3));
    const created = await createProject({ name: 'Parallel gated', idea: 'x [demo:parallel]', autonomy: 'every_stage', demo: false });
    let p = await drive(created.id);
    const seen: string[] = [];
    while (p.status === 'awaiting_approval') {
      seen.push(p.gate!.ticketId ?? p.gate!.stage);
      if (p.gate!.ticketId === 'T1') expect(p.pendingGates?.map((g) => g.ticketId)).toEqual(['P1']); // built together, approved in turn
      await decideGate(p.id, 'approve', '');
      p = await drive(p.id);
    }
    expect(p.status).toBe('done');
    expect(seen).toEqual(['discover', 'ideas', 'architecture', 'plan', 'T1', 'P1', 'T2', 'verify', 'security', 'document']);
  });

  it('with one agent at a time, nothing overlaps', async () => {
    saveSettings(settings(1));
    const created = await createProject({ name: 'Sequential', idea: 'x [demo:parallel]', autonomy: 'autonomous', demo: false });
    const p = await drive(created.id);
    expect(p.status).toBe('done');
    const runs = p.runs;
    expect(runs.some((a) => runs.some((b) => a !== b && overlap(a, b)))).toBe(false);
  });
});
