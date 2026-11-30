import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { stepIns } from '../src/shared/views.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { actOnAdvice, blockFacts, explainBlockNow, whenExplained } from '../src/server/engine/advisor.ts';
import { createProject, decideGate, recoverInterrupted, retry, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
async function drive(id: string): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 600; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed') break;
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const run = async (flags: string) => drive((await createProject({ name: 'Blocked', idea: `A tool that greets people. ${flags}`, autonomy: 'autonomous', demo: true })).id);

describe('when the team is blocked', () => {
  const before = getSettings();
  beforeAll(() => saveSettings({ ...getSettings(), blockedReports: true, selfRepair: true }));
  afterAll(() => saveSettings({ ...getSettings(), blockedReports: before.blockedReports, selfRepair: before.selfRepair }));

  it('gets itself out, on the advisor\'s recommendation, without the owner', async () => {
    const p = await run('[demo:needshint]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'blocked_report').map((r) => r.role)).toEqual(['advisor']);
    expect(p.selfRepairs).toEqual([expect.objectContaining({ stage: 'build', ticketId: 'T1', title: 'Try again with a precise instruction' })]);
    expect(p.selfRepairs![0]!.headline).toMatch(/^Ticket T1, "Greeting function", is not finished: after \d+ attempt\(s\), its \w+ check still fails\.$/);
    expect(p.blocked).toBeUndefined();
    // The owner was never needed for it, and the count says so.
    const s = stepIns(p);
    expect(s).toMatchObject({ unplanned: 0, selfRepaired: 1 });
    // The advisor's instruction reached the developer.
    expect(p.tickets.find((t) => t.id === 'T1')!.status).toBe('done');
  });

  it('tries by itself once only, then puts the facts, the reason and the choices in front of the owner', async () => {
    const p = await run('[demo:stuck]');
    expect(p.status).toBe('failed');
    expect(p.runs.filter((r) => r.task === 'blocked_report')).toHaveLength(2); // once before trying alone, once to explain why that did not work
    expect(p.selfRepairs).toHaveLength(1);
    const b = p.blocked!;
    expect(b).toMatchObject({ status: 'ready', stage: 'build', ticketId: 'T1', why: 'The greeting does not yet read as the approved example says it must.', checked: ['The failing test', 'The approved example'] });
    expect(b.tried!.map((t) => t.title)).toEqual(['Try again with a precise instruction']);
    expect(b.failing.length).toBeGreaterThan(0);
    const message = p.advisor!.find((m) => m.id === b.messageId)!;
    expect(message.options!.map((o) => [o.title, o.action, o.sure, !!o.cost, !!o.risk, !!o.next])).toEqual([
      ['Try again with a precise instruction', 'retry', 'checked', true, true, true],
      ['Change what the product must do', 'spec_change', 'inferred', true, true, true],
      ['Look at the ticket yourself', 'none', 'inferred', true, true, true], // an action that is not possible here gets no button
    ]);
    // This time the owner was needed: one rescue. The block the team tried alone is not counted twice.
    expect(stepIns(p)).toMatchObject({ unplanned: 1, selfRepaired: 1 });
    expect(blockFacts(p).headline).toBe(b.headline);
  });

  it('never changes the specification by itself, and lets the owner do so with one button', async () => {
    let p = await run('[demo:stuck] [demo:advisespec]');
    expect(p.status).toBe('failed');
    expect(p.selfRepairs).toBeUndefined();
    expect(p.runs.filter((r) => r.task === 'blocked_report')).toHaveLength(1);
    expect(p.spec!.version).toBe(1);
    const message = p.advisor!.find((m) => m.id === p.blocked!.messageId)!;
    expect(message.options![0]).toMatchObject({ title: 'Change what the product must do', recommended: true, action: 'spec_change' });
    await actOnAdvice(p.id, message.id, 0);
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.spec!.version).toBe(2);
    expect(p.advisor!.find((m) => m.id === message.id)!.chosen).toBe(0);
  });

  it('lets the team try alone again after the owner has stepped in', async () => {
    let p = await run('[demo:stuck]');
    expect(p.autoTried).toHaveLength(1);
    retry(p.id, 'Please try once more.');
    p = await drive(p.id);
    expect(p.status).toBe('failed');
    expect(p.selfRepairs).toHaveLength(2); // the owner's retry reset it, so the team tried its own way out once more
  });

  it('always records the plain facts, and writes the explanation when the owner asks for it', async () => {
    saveSettings({ ...getSettings(), blockedReports: false });
    let p = await run('[demo:stuck]');
    saveSettings({ ...getSettings(), blockedReports: true });
    expect(p.status).toBe('failed');
    expect(p.runs.some((r) => r.task === 'blocked_report')).toBe(false);
    // No advisor was involved, and the owner is still told what stopped and where.
    expect(p.blocked).toMatchObject({ status: 'none', stage: 'build', ticketId: 'T1' });
    expect(p.blocked!.headline).toMatch(/^Ticket T1, "Greeting function", is not finished/);
    // Asked by hand, the advisor explains, and tries nothing by itself: the owner is here to choose.
    explainBlockNow(p.id);
    expect(reload(p.id).blocked!.status).toBe('thinking');
    await whenExplained(p.id);
    p = reload(p.id);
    expect(p.blocked).toMatchObject({ status: 'ready', why: 'The greeting does not yet read as the approved example says it must.' });
    expect(p.status).toBe('failed');
    expect(p.selfRepairs).toBeUndefined();
    expect(() => explainBlockNow((reload(p.id)).id)).not.toThrow();
    await whenExplained(p.id);
  });

  it('treats a restart of the harness as a restart, not as a puzzle', async () => {
    const stuck = await run('[demo:stuck]');
    const runs = stuck.runs.length;
    // As after a restart mid-step: the project is found "running" with nobody working on it.
    const raw = reload(stuck.id);
    Object.assign(raw, { status: 'running', error: undefined, blocked: undefined });
    await recoverInterrupted([raw]);
    const p = reload(stuck.id);
    expect(p.status).toBe('failed');
    expect(p.blocked).toMatchObject({ interrupted: true, status: 'none', failing: [] });
    expect(p.blocked!.headline).toMatch(/^The harness was restarted while the team was working on the stage "Build"\. Nothing is wrong with your product/);
    expect(p.runs.length).toBe(runs); // no advisor run is spent on it
  });
});
