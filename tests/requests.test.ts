import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { addRequest, createProject, decideGate, editRequest, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function drive(id: string, each?: (p: Project) => Promise<boolean | void> | boolean | void): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 600; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed') break;
    if (each && (await each(p))) continue;
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'Yes'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const built = async (flags: string, autonomy: Project['autonomy'] = 'autonomous') => drive((await createProject({ name: 'Requests', idea: `A tool that greets people. ${flags}`, autonomy, demo: true })).id);

describe('asking for something of a product that is already built', () => {
  it('takes a small request from the owner\'s words to a new version, leaving what was built alone', async () => {
    let p = await built('');
    expect(p.status).toBe('done');
    const testersBefore = p.runs.filter((r) => r.task === 'persona_test').length;
    const attemptsBefore = p.tickets.map((t) => t.attempts);
    addRequest(p.id, 'new', 'I want to be able to get the greeting in capital letters.');
    p = await drive(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.version).toBe(2);
    expect(p.requests).toEqual([expect.objectContaining({ id: 'C1', kind: 'new', status: 'done', size: 'small', version: 2, tickets: ['T10'], examples: { added: ['E4'], changed: [], removed: [] }, summary: 'People can ask for the greeting in capital letters.' })]);
    expect(p.spec!.version).toBe(2);
    // A small request skips the questions and the design check, and never repeats the first version's stages.
    const mine = p.runs.filter((r) => r.task.startsWith('change_')).map((r) => r.task);
    expect(mine).toEqual(['change_triage', 'change_spec', 'change_plan']);
    expect(p.questions.some((q) => q.request === 'C1')).toBe(false);
    for (const once of ['brief', 'architecture', 'plan', 'arch_review'] as const) expect(p.runs.filter((r) => r.task === once)).toHaveLength(1);
    // It was built, tested, audited and documented like any other work.
    expect(p.tickets.find((t) => t.id === 'T10')).toMatchObject({ status: 'done', request: 'C1', examples: ['E4'] });
    expect(p.tickets.find((t) => t.id === 'T10')!.exampleResults!.E4!.state).toBe('passed');
    expect(p.runs.filter((r) => r.task === 'persona_test').length).toBe(testersBefore * 2);
    expect(p.runs.filter((r) => r.task === 'security')).toHaveLength(2);
    expect(p.runs.filter((r) => r.task === 'docs_write').length).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.join(p.workspace, 'src/extra-T10.js'))).toBe(true);
    expect(fs.readFileSync(path.join(p.workspace, 'docs/spec-examples.md'), 'utf8')).toMatch(/specification version 2[\s\S]*\| E4 \| Shouting the greeting/);
    expect(p.tickets.slice(0, 2).map((t) => t.attempts)).toEqual(attemptsBefore);
  });

  it('asks about a large request, shows the owner exactly what changes, and redoes it when sent back', async () => {
    let p = await built('[demo:bigchange] [demo:changeedit]', 'every_stage');
    expect(p.status).toBe('done');
    addRequest(p.id, 'new', 'People should be able to get a loud greeting.');
    let sentBack = false;
    const seen: string[] = [];
    p = await drive(p.id, async (q) => {
      if (q.status === 'awaiting_answers') expect(q.questions.filter((x) => x.answer === undefined).map((x) => [x.stage, x.request, x.id])).toEqual([['change', 'C1', 'C1-q1']]);
      if (q.status !== 'awaiting_approval') return false;
      seen.push(q.gate!.title);
      if (q.gate!.change && !sentBack) {
        sentBack = true;
        expect(q.gate).toMatchObject({ change: 'C1', stage: 'plan', title: 'Request C1: what will change in the specification' });
        expect(q.gate!.summary).toMatch(/### New examples[\s\S]*\*\*E4 Shouting the greeting\.\*\*[\s\S]*### Examples that change[\s\S]*\*\*E2 [\s\S]*names the problem[\s\S]*Before, E2 read:[\s\S]*nothing is returned/);
        expect(q.runs.some((r) => r.task === 'change_design' || r.task === 'change_plan')).toBe(false); // nothing is planned before the owner agrees
        await decideGate(q.id, 'changes', 'Make it clear the loud greeting is optional.');
        return true;
      }
      return false;
    });
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(seen.filter((t) => t.startsWith('Request C1'))).toEqual(['Request C1: what will change in the specification', 'Request C1: what will change in the specification', 'Request C1: the plan']);
    expect(p.runs.filter((r) => r.task.startsWith('change_')).map((r) => r.task)).toEqual(['change_triage', 'change_spec', 'change_spec', 'change_design', 'change_plan']);
    expect(p.requests![0]).toMatchObject({ size: 'large', status: 'done', examples: { added: ['E4'], changed: ['E2'], removed: [] } });
    // The example whose meaning changed now belongs to the ticket that rebuilt it.
    expect(p.tickets.find((t) => t.id === 'T1')!.examples).toEqual(['E1']);
    expect(p.tickets.find((t) => t.id === 'T10')!.examples.sort()).toEqual(['E2', 'E4']);
    expect(p.spec!.version).toBe(3); // written twice
  });

  it('keeps requests in a list the owner can reorder, builds them one after another, and refuses a ticket id already in use', async () => {
    let p = await built('[demo:clashid]');
    expect(() => addRequest(p.id, 'fault', 'short')).toThrow(/sentence or two/);
    addRequest(p.id, 'fault', 'The greeting should be available in capitals, it is not.');
    addRequest(p.id, 'new', 'A second thing I would like to have.');
    addRequest(p.id, 'new', 'A third thing I would like to have.');
    p = reload(p.id);
    expect(p.requests!.map((r) => [r.id, r.status])).toEqual([['C1', 'active'], ['C2', 'waiting'], ['C3', 'waiting']]);
    expect(() => editRequest(p.id, 'C1', 'remove')).toThrow(/has not been started/);
    editRequest(p.id, 'C3', 'up');
    expect(reload(p.id).requests!.map((r) => r.id)).toEqual(['C1', 'C3', 'C2']);
    editRequest(p.id, 'C2', 'remove');
    p = await drive(p.id);
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    expect(p.requests!.map((r) => [r.id, r.status, r.version, r.tickets])).toEqual([['C1', 'done', 2, ['T10']], ['C3', 'done', 3, ['T11']]]);
    expect(p.version).toBe(3);
    expect(p.tickets.map((t) => t.id)).toEqual(['T1', 'T2', 'T10', 'T11']);
    expect(p.runs.filter((r) => r.task === 'change_plan').length).toBeGreaterThanOrEqual(2);
  });

  it('cannot be asked before the specification of the first version is approved', async () => {
    const created = await createProject({ name: 'Early', idea: 'A tool that greets people.', autonomy: 'every_stage', demo: true });
    await whenSettled(created.id);
    expect(() => addRequest(created.id, 'new', 'Something I thought of right away.')).toThrow(/once the specification is approved/);
  });
});
