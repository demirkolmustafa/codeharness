import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Autonomy, Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { createProject, decideGate, pickDrafts, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
const git = (ws: string, ...args: string[]) => execFileSync('git', args, { cwd: ws, encoding: 'utf8' }).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Start a project and carry it, approving and answering everything, until an approval with this title is waiting. */
async function until(autonomy: Autonomy, flags: string, title: RegExp, settle = true): Promise<Project> {
  const created = await createProject({ name: 'Drafts', idea: `A tool that greets people. ${flags}`, autonomy, demo: true });
  const id = created.id;
  for (let i = 0; i < 4000; i++) {
    const p = reload(id);
    if (p.status === 'awaiting_approval' && p.gate && title.test(p.gate.title)) {
      if (settle) await whenSettled(id);
      return reload(id);
    }
    if (p.status === 'failed' || p.status === 'done') throw new Error(`ended as ${p.status}: ${p.error ?? ''}`);
    if (p.status === 'awaiting_answers') {
      submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    } else if (p.status === 'awaiting_approval' && p.gate) {
      await whenSettled(id);
      await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
    }
    await sleep(5);
  }
  throw new Error('never got there');
}

afterEach(() => {
  delete process.env.CODEHARNESS_MOCK_DELAY_MS;
  process.env.CODEHARNESS_MOCK_DELAY_MS = '0';
  saveSettings({ ...getSettings(), parallelAgents: 1 });
});

describe('drafting ahead of a dependency', () => {
  it('builds the dependent ticket on top of unmerged, checked work while the owner decides, and does not redo it afterwards', async () => {
    let p = await until('every_stage', '', /^Ticket T1/);
    const [t1, t2] = [p.tickets.find((t) => t.id === 'T1')!, p.tickets.find((t) => t.id === 'T2')!];
    expect(t1.status).toBe('awaiting_approval'); // nothing was decided for the owner
    expect(t2).toMatchObject({ status: 'todo', draft: { on: ['T1'], ready: true } });
    // The draft is real, checked work: tests written, code built, reviewed, all marked as a draft.
    const drafted = p.runs.filter((r) => r.ticketId === 'T2' && r.task !== 'review_standards');
    expect(p.runs.filter((r) => r.ticketId === 'T2' && r.task === 'review_standards')).toHaveLength(1);
    expect(drafted.map((r) => [r.task, r.label ?? ''])).toEqual([['acceptance', 'draft'], ['implement', 'draft'], ['review', '']]);
    // None of it has reached the main version, and neither has the ticket it depends on.
    expect(fs.existsSync(path.join(p.workspace, 'src/cli.js'))).toBe(false);
    expect(git(p.workspace, 'log', '--oneline', 'main')).not.toMatch(/Merge T1|Merge T2/);
    expect(p.gate!.title).toMatch(/^Ticket T1/); // still the same question in front of the owner
    const gateId = p.gate!.id;
    expect(gateId).toBeTruthy();

    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.gate!.title).toMatch(/^Ticket T2/);
    expect(p.gate!.id).not.toBe(gateId);
    // T1 landed as approved, so the draft only had to be brought up to date: no second developer run, no second review.
    const runs = p.runs.filter((r) => r.ticketId === 'T2');
    expect(runs.filter((r) => r.task === 'implement' || r.task === 'fix')).toHaveLength(1);
    expect(runs.filter((r) => r.task === 'review')).toHaveLength(1);
    expect(runs.filter((r) => r.task === 'acceptance')).toHaveLength(1);
    expect(p.tickets.find((t) => t.id === 'T2')!.status).toBe('awaiting_approval');
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    expect(fs.existsSync(path.join(reload(p.id).workspace, 'src/cli.js'))).toBe(true);
  });

  it('lets the owner decide while a draft is still being built', async () => {
    process.env.CODEHARNESS_MOCK_DELAY_MS = '120';
    let p = await until('every_stage', '', /^Ticket T1/, false); // do not wait for the team to stop
    await sleep(60);
    expect(reload(p.id).tickets.find((t) => t.id === 'T2')!.status).toBe('in_progress'); // the draft is under way
    await decideGate(p.id, 'approve', ''); // the owner does not wait for it
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.tickets.find((t) => t.id === 'T1')!.status).toBe('done');
    expect(p.gate!.title).toMatch(/^Ticket T2/);
    expect(p.runs.filter((r) => r.ticketId === 'T2' && (r.task === 'implement' || r.task === 'fix'))).toHaveLength(1);
  });

  it('keeps the draft when the owner sends the dependency back, and carries on once it lands', async () => {
    let p = await until('every_stage', '', /^Ticket T1/);
    expect(p.tickets.find((t) => t.id === 'T2')!.draft?.ready).toBe(true);
    await decideGate(p.id, 'changes', 'Greet more warmly.');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.gate!.title).toMatch(/^Ticket T1/); // rebuilt and waiting again
    expect(p.tickets.find((t) => t.id === 'T2')!).toMatchObject({ status: 'todo', draft: { ready: true } }); // not thrown away, not merged
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    p = reload(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('awaiting_approval');
    expect(p.gate!.title).toMatch(/^Ticket T2/);
  });

  it('drafts nothing on top of a ticket that is only asking a question, or when no approval is pending', async () => {
    const p = await until('autonomous', '[demo:ask]', /^Ticket T1/);
    expect(p.gate!.escalation?.kind).toBe('question');
    expect(pickDrafts(p, 3)).toEqual([]);
    expect(p.tickets.find((t) => t.id === 'T2')!.draft).toBeUndefined();
    expect(p.runs.some((r) => r.label === 'draft')).toBe(false);
  });
});

describe('steps that do not need each other', () => {
  it('run side by side when more than one agent may work, and the result is the same', async () => {
    saveSettings({ ...getSettings(), parallelAgents: 2 });
    process.env.CODEHARNESS_MOCK_DELAY_MS = '60';
    const created = await createProject({ name: 'Overlap', idea: 'A tool that greets people. [demo:sensitive]', autonomy: 'autonomous', demo: true });
    let p = reload(created.id);
    for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
      await whenSettled(p.id);
      p = reload(p.id);
      if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
      else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '');
    }
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const span = (task: string, role?: string, ticketId?: string) => {
      const r = p.runs.find((x) => x.task === task && (!role || x.role === role) && (!ticketId || x.ticketId === ticketId))!;
      return [new Date(r.startedAt).getTime(), new Date(r.endedAt!).getTime()] as const;
    };
    const overlap = (a: readonly [number, number], b: readonly [number, number]) => a[0] < b[1] && b[0] < a[1];
    expect(overlap(span('ux_screens'), span('arch_map'))).toBe(true); // the two pictures
    expect(overlap(span('review', 'reviewer', 'T2'), span('review', 'security', 'T2'))).toBe(true); // the two reviewers of the sensitive ticket
    expect(overlap(span('readiness'), [span('security')[0], span('pentest')[1]])).toBe(true); // readiness beside the audit and the attack
    expect(p.archMap && p.sketches && p.readiness && p.tickets.find((t) => t.id === 'T2')!.secondReview).toBeTruthy();
    expect(fs.existsSync(path.join(p.workspace, 'docs/readiness-report.md'))).toBe(true);
  });
});

describe('drafting as soon as the dependency starts being built', () => {
  async function finish(flags: string): Promise<Project> {
    const created = await createProject({ name: 'Early', idea: `A tool that greets people. ${flags}`, autonomy: 'autonomous', demo: true });
    let p = reload(created.id);
    for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
      await whenSettled(p.id);
      p = reload(p.id);
      if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
      else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '');
    }
    return p;
  }

  it('a spare agent starts the dependent ticket alongside its dependency, and it is checked only once that is merged', async () => {
    saveSettings({ ...getSettings(), parallelAgents: 2, draftTiming: 'early' });
    process.env.CODEHARNESS_MOCK_DELAY_MS = '60';
    const p = await finish('[demo:apart]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const t2 = p.runs.filter((r) => r.ticketId === 'T2' && r.task !== 'review_standards');
    expect(p.runs.filter((r) => r.ticketId === 'T2' && r.task === 'review_standards')).toHaveLength(1); // and its writing was checked once too
    expect(t2.map((r) => [r.task, r.label ?? ''])).toEqual([['acceptance', 'draft'], ['implement', 'draft'], ['review', '']]); // built once, as a draft; reviewed once, when really checked
    // It was under way while T1 was still being built.
    const t1End = Math.max(...p.runs.filter((r) => r.ticketId === 'T1').map((r) => new Date(r.endedAt!).getTime()));
    expect(new Date(t2[0]!.startedAt).getTime()).toBeLessThan(t1End);
    // The early draft itself was never treated as checked.
    expect(p.tickets.find((t) => t.id === 'T2')!).toMatchObject({ status: 'done', draft: { on: ['T1'], early: true, merged: true } });
    expect(p.tickets.find((t) => t.id === 'T2')!.draft!.ready).toBeUndefined();
    expect(p.tickets.find((t) => t.id === 'T2')!.checks!.every((c) => c.ok)).toBe(true);
  });

  it('does not happen with one agent, when two tickets share files, or when the setting says to wait', async () => {
    process.env.CODEHARNESS_MOCK_DELAY_MS = '0';
    saveSettings({ ...getSettings(), parallelAgents: 1, draftTiming: 'early' });
    expect((await finish('[demo:apart]')).runs.some((r) => r.label === 'draft')).toBe(false); // no spare agent
    saveSettings({ ...getSettings(), parallelAgents: 2, draftTiming: 'early' });
    const shared = await finish(''); // both tickets may change the test folder
    expect(shared.tickets.find((t) => t.id === 'T2')!.draft).toBeUndefined();
    expect(shared.runs.filter((r) => r.ticketId === 'T2' && r.task === 'acceptance').map((r) => r.label)).toEqual(['ahead of its turn']); // its tests were still written early
    saveSettings({ ...getSettings(), parallelAgents: 2, draftTiming: 'checked' });
    expect((await finish('[demo:apart]')).tickets.find((t) => t.id === 'T2')!.draft?.early).toBeUndefined();
    saveSettings({ ...getSettings(), draftTiming: 'early' });
  });
});

describe('writing tests ahead', () => {
  it('uses a spare agent to write the next ticket\'s tests while the current one is built', async () => {
    saveSettings({ ...getSettings(), parallelAgents: 2 });
    const p = await until('every_stage', '', /^Ticket T1/);
    const early = p.runs.filter((r) => r.ticketId === 'T2' && r.task === 'acceptance');
    expect(early.map((r) => r.label)).toEqual(['ahead of its turn']);
    // Written while T1 was being built, not after it.
    const t1Done = p.runs.filter((r) => r.ticketId === 'T1').at(-1)!;
    expect(new Date(early[0]!.startedAt).getTime()).toBeLessThanOrEqual(new Date(t1Done.endedAt!).getTime());
    await decideGate(p.id, 'approve', '');
    await whenSettled(p.id);
    const q = reload(p.id);
    expect(q.error).toBeUndefined();
    expect(q.runs.filter((r) => r.ticketId === 'T2' && r.task === 'acceptance')).toHaveLength(1); // not written twice
    expect(q.gate!.title).toMatch(/^Ticket T2/);
  });
});
