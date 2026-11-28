import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { listCases, listResults, runEvalOnce, startEval, summarise, whenEvalsDone } from '../src/server/engine/evals.ts';
import { createProject, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

async function finished(name: string, flags = ''): Promise<Project> {
  const c = await createProject({ name, idea: `x ${flags}`, autonomy: 'autonomous', demo: true });
  await whenSettled(c.id);
  let p = loadProject(c.id) as Project;
  while (p.status === 'awaiting_answers') {
    submitAnswers(c.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'A'])));
    await whenSettled(c.id);
    p = loadProject(c.id) as Project;
  }
  return p;
}

describe('evals built from your own finished work', () => {
  it('saves each merged ticket that has examples as a case pinned to its starting commit', async () => {
    const p = await finished('Eval source');
    const cases = listCases().filter((c) => c.projectId === p.id);
    expect(cases.map((c) => c.ticket.id).sort()).toEqual(['T1', 'T2']);
    const t1 = cases.find((c) => c.ticket.id === 'T1')!;
    expect(t1.startSha).toBe(p.tickets[0]!.testsSha);
    expect(t1.examples.map((e) => e.id)).toEqual(['E1', 'E2']);
  });

  it('runs a case from a clean checkout, judges it with the project\'s checks, and groups results by setup', async () => {
    const p = await finished('Eval pass');
    const c = listCases().find((x) => x.projectId === p.id && x.ticket.id === 'T1')!;
    startEval(c.id, 2);
    expect(() => startEval(c.id, 1)).toThrow(/already running/);
    await whenEvalsDone();
    const mine = listResults().filter((r) => r.caseId === c.id);
    expect(mine.map((r) => r.ok)).toEqual([true, true]);
    const [summary] = summarise(c.id);
    expect(summary).toMatchObject({ runs: 2, passed: 2, askedForHelp: 0 });
    expect(summary!.config).toMatch(/^mock · default model · ultracave voice · instructions #[0-9a-f]{6}$/);
  });

  it('fails a first attempt that only works with leftover files, even though the original ticket was eventually merged', async () => {
    const p = await finished('Eval fail', '[demo:leftover]');
    expect(p.status).toBe('done'); // the ticket itself got there on its second attempt
    const c = listCases().find((x) => x.projectId === p.id && x.ticket.id === 'T1')!;
    const r = await runEvalOnce(c);
    expect(r.ok).toBe(false);
    expect(r.failed).toContain('test');
  });

  it('counts a run where the agent stops to ask as not passed', async () => {
    const p = await finished('Eval source for asking');
    const c = listCases().find((x) => x.projectId === p.id && x.ticket.id === 'T1')!;
    const r = await runEvalOnce({ ...c, idea: 'x [demo:escalate]' });
    expect(r).toMatchObject({ ok: false, askedForHelp: true });
  });
});
