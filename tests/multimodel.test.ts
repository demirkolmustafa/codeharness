import { afterEach, describe, expect, it } from 'vitest';
import { ROLES, type Project, type RoleAssignment, type Settings } from '../src/shared/types.ts';
import { defaultSettings, getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';
import { vendorOf } from '../src/server/engine/runner.ts';

const reload = (id: string) => loadProject(id) as Project;
const mock = (model: string): RoleAssignment => ({ agent: 'mock', model });

/** A real (not demo) project whose every role is played by the simulated agent, so the choice of account and model is the real code path. */
function allMock(over: Partial<Settings> = {}, roles: Partial<Settings['roles']> = {}, fallbacks: Partial<Settings['fallbacks']> = {}): void {
  const base = defaultSettings();
  saveSettings({
    ...base,
    parallelAgents: 1,
    draftTiming: 'off',
    roles: { ...(Object.fromEntries(ROLES.map((r) => [r, mock('a/one')])) as Settings['roles']), ...roles },
    fallbacks: { ...(Object.fromEntries(ROLES.map((r) => [r, []])) as unknown as Settings['fallbacks']), ...fallbacks },
    ...over,
  });
}

async function run(flags: string, demo = false, stopAt?: RegExp): Promise<Project> {
  const created = await createProject({ name: 'Models', idea: `A tool that greets people. ${flags}`, autonomy: 'autonomous', demo });
  let p = reload(created.id);
  for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
    await whenSettled(p.id);
    p = reload(p.id);
    if (stopAt && p.status === 'awaiting_approval' && stopAt.test(p.gate!.title)) return p;
    if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '');
  }
  return p;
}

afterEach(() => saveSettings({ ...defaultSettings(), parallelAgents: 1 }));

describe('cheaper models first', () => {
  it('gives a ticket\'s first attempt to the cheapest model and later attempts to stronger ones', async () => {
    allMock({ tiers: { mock: { fast: 'x/cheap', balanced: 'x/middle', strong: 'x/best' } } });
    const p = await run('[demo:stuck]');
    const built = p.runs.filter((r) => r.ticketId === 'T1' && (r.task === 'implement' || r.task === 'fix'));
    expect(built.map((r) => [r.task, r.model])).toEqual([['implement', 'x/cheap'], ['fix', 'x/middle']]); // it stalled after two, so no third; a third would have gone to x/best
    // Roles that judge rather than build keep the model the owner gave them.
    expect(p.runs.find((r) => r.task === 'acceptance')!.model).toBe('a/one');
    expect(p.runs.find((r) => r.task === 'architecture')!.model).toBe('a/one');
  });

  it('leaves the owner\'s chosen model alone when switched off, or when no tiers are set for the tool', async () => {
    allMock({ modelCascade: false, tiers: { mock: { fast: 'x/cheap', balanced: 'x/middle', strong: 'x/best' } } });
    expect((await run('')).runs.filter((r) => r.task === 'implement').every((r) => r.model === 'a/one')).toBe(true);
    allMock();
    expect((await run('')).runs.filter((r) => r.task === 'implement').every((r) => r.model === 'a/one')).toBe(true);
  });
});

describe('not checked by the company that made it', () => {
  it('tells companies apart by tool, or by the provider in the model name for tools that host several', () => {
    expect([vendorOf({ agent: 'claude', model: 'opus' }), vendorOf({ agent: 'codex', model: '' }), vendorOf({ agent: 'opencode', model: 'openrouter/x' }), vendorOf({ agent: 'opencode', model: 'nano-gpt/y' })]).toEqual(['claude', 'codex', 'opencode:openrouter', 'opencode:nano-gpt']);
  });

  it('sends the review to another company\'s model when the reviewer has one, and says so when it has none', async () => {
    allMock({}, { backend: mock('a/one'), frontend: mock('a/one'), reviewer: mock('a/two') }, { reviewer: [mock('b/three')] });
    let p = await run('');
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'review').every((r) => r.model === 'b/three')).toBe(true); // the first choice shares a company with the builder
    expect(p.tickets.every((t) => !(t.warnings ?? []).some((w) => w.includes('same company')))).toBe(true);

    allMock({}, { reviewer: mock('a/two') });
    p = await run('');
    expect(p.runs.filter((r) => r.task === 'review').every((r) => r.model === 'a/two')).toBe(true);
    expect(p.tickets.every((t) => (t.warnings ?? []).some((w) => /built and reviewed by models from the same company/.test(w)))).toBe(true);
  });
});

describe('two builders on a hard ticket', () => {
  it('has two different models build it, checks both, and keeps the one the reviewer prefers', async () => {
    allMock({}, {}, { backend: [mock('b/two')] });
    let p = await run('[demo:hard]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const builds = p.runs.filter((r) => r.ticketId === 'T1' && r.task === 'implement');
    expect(builds.map((r) => [r.label ?? '', r.model]).sort()).toEqual([['', 'a/one'], ['second builder', 'b/two']]);
    expect(p.runs.filter((r) => r.task === 'compare')).toHaveLength(1);
    expect(p.tickets.find((t) => t.id === 'T1')!.rival).toMatchObject({ chosen: 'A', a: 'mock a/one', b: 'mock b/two' });
    expect(p.runs.filter((r) => r.ticketId === 'T2' && r.task === 'implement')).toHaveLength(1); // only the ticket marked hard is built twice

    p = await run('[demo:hard] [demo:rivalwins]');
    expect(p.status).toBe('done');
    expect(p.tickets.find((t) => t.id === 'T1')!.rival!.chosen).toBe('B');
    expect(p.tickets.find((t) => t.id === 'T1')!.checks!.every((c) => c.ok)).toBe(true); // what was kept is what was checked
  });

  it('builds it once when the role has no second model to call on', async () => {
    allMock();
    const p = await run('[demo:hard]');
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.label === 'second builder')).toHaveLength(0);
    expect(p.tickets.find((t) => t.id === 'T1')!.rival).toBeUndefined();
  });
});

describe('a second opinion before the owner is stopped', () => {
  it('does not send a "wrong test" question to the owner when a second model blames the product instead', async () => {
    saveSettings({ ...getSettings(), parallelAgents: 1 });
    const p = await run('[demo:stuck] [demo:diagnose-test] [demo:dispute]', true);
    expect(p.runs.filter((r) => r.task === 'diagnose').map((r) => r.role)).toEqual(['advisor', 'reviewer']);
    const t = p.tickets.find((x) => x.diagnosis)!;
    expect(t.diagnosis).toMatchObject({ cause: 'product' });
    expect(t.diagnosis!.disputed).toMatch(/A second model judged the cause to be the product/);
    expect(p.runs.filter((r) => r.task === 'acceptance' && r.ticketId === t.id)).toHaveLength(1); // the tests were not rewritten on one model's say-so
    expect(p.gate?.escalation?.kind).not.toBe('test_wrong');
  });

  it('shows the owner where a second model rates a serious security finding lower, without lowering it', async () => {
    const p = await run('[demo:insecure] [demo:overrated]', true, /^Security report/);
    expect(p.security!.verdict).toBe('fail'); // the first rating decides
    const f = p.security!.findings.find((x) => x.severity === 'high')!;
    expect(f.second).toEqual({ severity: 'medium', why: 'It needs a name longer than any real one to matter.' });
    expect(p.gate!.summary).toMatch(/### Where a second model disagrees[\s\S]*was rated high\. A second model rates it medium/);
    expect(p.gate!.reasons).toEqual(['The security audit or penetration test found a critical or high severity problem.']);
  });
});
