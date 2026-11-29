import { describe, expect, it } from 'vitest';
import type { Project, Ticket, Wait } from '../src/shared/types.ts';
import { stepIns, stepInsByWeek } from '../src/shared/views.ts';
import { loadProject } from '../src/server/core/store.ts';
import { createProject, decideGate, retry, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
const ticket = (id: string, status: Ticket['status']) => ({ id, status }) as Ticket;

describe('counting how often the owner was needed', () => {
  it('keeps planned decisions apart from rescues, and counts the tickets that needed neither', () => {
    const waits: Wait[] = [
      { kind: 'awaiting_answers', from: '2026-11-02T10:00:00Z', to: '2026-11-02T10:05:00Z', why: 'questions' },
      { kind: 'awaiting_approval', from: '2026-11-02T11:00:00Z', to: '2026-11-02T11:01:00Z', why: 'approval', outcome: 'changes' },
      { kind: 'awaiting_approval', from: '2026-11-03T09:00:00Z', to: '2026-11-03T09:30:00Z', why: 'asked', ticketId: 'T2', what: 'T2 needs a decision' },
      { kind: 'failed', from: '2026-11-03T12:00:00Z', to: '2026-11-03T13:00:00Z', why: 'blocked', ticketId: 'T3' },
      { kind: 'awaiting_approval', from: '2026-11-04T09:00:00Z', to: '2026-11-04T09:02:00Z', why: 'stopped' },
    ];
    const s = stepIns({ waits, tickets: [ticket('T1', 'done'), ticket('T2', 'done'), ticket('T3', 'done'), ticket('T4', 'todo')] });
    expect(s).toMatchObject({ planned: 2, unplanned: 3, sentBack: 1, ticketsDone: 3, ticketsUntouched: 1, approximate: false, by: { approval: 1, questions: 1, asked: 1, stopped: 1, blocked: 1 } });
    expect(s.events.filter((e) => !e.planned).map((e) => [e.why, e.ticketId, e.seconds])).toEqual([['asked', 'T2', 1800], ['blocked', 'T3', 3600], ['stopped', undefined, 120]]);
  });

  it('still counts stops recorded before reasons were kept, and says the split is approximate', () => {
    const s = stepIns({ waits: [{ kind: 'awaiting_approval', from: '2026-11-02T11:00:00Z', to: '2026-11-02T11:01:00Z' }, { kind: 'failed', from: '2026-11-02T12:00:00Z', to: '2026-11-02T12:01:00Z' }], tickets: [] });
    expect(s).toMatchObject({ planned: 1, unplanned: 1, approximate: true });
  });

  it('adds every project up week by week, weeks starting on Monday', () => {
    const now = new Date('2026-11-26T12:00:00').getTime(); // a Thursday
    const at = (d: string): Wait => ({ kind: 'failed', from: new Date(d).toISOString(), to: new Date(d).toISOString(), why: 'blocked' });
    const weeks = stepInsByWeek([{ waits: [at('2026-11-23T08:00:00'), at('2026-11-22T23:00:00')], tickets: [] }, { waits: [at('2026-11-25T08:00:00'), { ...at('2026-11-24T08:00:00'), kind: 'awaiting_approval', why: 'approval' }, at('2026-09-01T08:00:00')], tickets: [] }], 3, now);
    expect(weeks.map((w) => [w.unplanned, w.planned])).toEqual([[0, 0], [1, 0], [2, 1]]);
  });
});

describe('what the harness writes down each time it stops for the owner', () => {
  async function drive(id: string, each?: (p: Project) => Promise<void> | void): Promise<Project> {
    let p = reload(id);
    for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
      await whenSettled(p.id);
      p = reload(p.id);
      if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
      else if (p.status === 'awaiting_approval') {
        if (each) await each(p);
        else await decideGate(p.id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
      }
    }
    return p;
  }

  it('needs the owner only for the interview when nothing goes wrong and no approvals are asked for', async () => {
    const p = await drive((await createProject({ name: 'Smooth', idea: 'A tool that greets people.', autonomy: 'autonomous', demo: true })).id);
    expect(p.status).toBe('done');
    const s = stepIns(p);
    expect(s.unplanned).toBe(0);
    expect(s.by.approval).toBe(0);
    expect(s.by.questions).toBeGreaterThan(0);
    expect(s).toMatchObject({ ticketsDone: 2, ticketsUntouched: 2 });
  });

  it('records a developer\'s question as the team asking, against its ticket, and an approval sent back as sent back', async () => {
    let sent = false;
    const p = await drive((await createProject({ name: 'Asking', idea: 'A tool that greets people. [demo:ask]', autonomy: 'every_stage', demo: true })).id, async (q) => {
      const gate = q.gate!;
      if (gate.escalation?.kind === 'question') await decideGate(q.id, 'approve', 'An exclamation mark');
      else if (!sent && /^Product brief/.test(gate.title)) { sent = true; await decideGate(q.id, 'changes', 'Say who it is for.'); }
      else await decideGate(q.id, 'approve', '', undefined, q.ideas && !q.ideas.decided ? Object.fromEntries(q.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
    });
    const s = stepIns(p);
    const asked = (p.waits ?? []).filter((w) => w.why === 'asked');
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0]).toMatchObject({ ticketId: 'T1' });
    expect(s.sentBack).toBe(1);
    expect(s.by.approval).toBeGreaterThan(3);
    expect(s.ticketsUntouched).toBeLessThan(s.ticketsDone);
  });

  it('records blocked work as a rescue, with what stopped it', async () => {
    let p = await drive((await createProject({ name: 'Stuck', idea: 'A tool that greets people. [demo:stuck]', autonomy: 'autonomous', demo: true })).id);
    expect(p.status).toBe('failed');
    let s = stepIns(p);
    expect(s.by.blocked).toBe(1);
    expect(s.events.at(-1)).toMatchObject({ why: 'blocked', planned: false, ticketId: 'T1' });
    expect(s.events.at(-1)!.what.length).toBeGreaterThan(10);
    retry(p.id);
    p = await drive(p.id);
    s = stepIns(p);
    expect(s.by.blocked).toBe(2); // it got stuck again: a second rescue
  });
});
