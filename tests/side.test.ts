import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { answerSide, createProject, decideGate, submitAnswers, suggestSide, whenSettled, whenSuggested } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
async function until(id: string, stop: (p: Project) => boolean): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 600; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed' || stop(p)) break;
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const start = async (autonomy: Project['autonomy']) => (await createProject({ name: 'Side', idea: 'A tool that greets people.', autonomy, demo: true })).id;
const atTicket = (p: Project) => p.status === 'awaiting_approval' && !!p.gate?.ticketId;
const never = () => false;

describe('the owner\'s own list, for while the team builds', () => {
  const before = getSettings();
  beforeAll(() => saveSettings({ ...getSettings(), sideTasks: true }));
  afterAll(() => saveSettings({ ...getSettings(), sideTasks: before.sideTasks }));

  it('is made when building starts, and never holds the build up', async () => {
    const p = await until(await start('autonomous'), never);
    expect(p.status).toBe('done');
    expect(p.runs.filter((r) => r.task === 'side_tasks').map((r) => r.role)).toEqual(['ux_designer']);
    expect(p.side!.items.map((x) => [x.id, x.kind, x.title, x.suggestible, x.status])).toEqual([
      ['S1', 'name', 'A name for the product', true, 'open'],
      ['S2', 'look', 'Colours', true, 'open'],
      ['S3', 'look', 'A logo or icon', true, 'open'],
      ['S4', 'prepare', 'An account for sending greetings', false, 'open'], // nothing an agent can suggest for something only the owner can do
    ]);
    // Nothing was decided, so nothing extra was built and nobody waited.
    expect(p.tickets.map((t) => t.id)).toEqual(['T1', 'T2']);
    expect(p.side!.polish).toBeUndefined();
    const order = p.runs.map((r) => r.task);
    expect(order.indexOf('side_tasks')).toBeLessThan(order.indexOf('implement'));
  });

  it('offers choices only when asked, shows drawings and colours safely, and takes the owner\'s pick', async () => {
    const id = await start('every_stage');
    let p = await until(id, atTicket);
    expect(p.runs.some((r) => r.task === 'side_suggest')).toBe(false);
    expect(() => suggestSide(id, 'S4')).toThrow(/for you to prepare/);
    suggestSide(id, 'S2');
    expect(reload(id).side!.items[1]!.suggesting).toBe(true);
    await whenSuggested(id);
    suggestSide(id, 'S3');
    await whenSuggested(id);
    p = reload(id);
    const [, colours, logo] = p.side!.items;
    expect(colours!.suggesting).toBeUndefined();
    expect(colours!.suggestions).toEqual([{ value: 'Calm blue', note: 'Quiet and trustworthy.', swatches: ['#ffffff', '#111111', '#2b59c3'] }, { value: 'Warm' }]); // what is not a colour is dropped
    expect(logo!.suggestions!.map((s) => [s.value, !!s.svg])).toEqual([['Wave', true], ['Bad', false]]); // a drawing that carries a script is not kept
    expect(p.runs.filter((r) => r.task === 'side_suggest').map((r) => r.label)).toEqual(['colours', 'a logo or icon']);
    expect(p.status).toBe('awaiting_approval'); // the team's own work was not disturbed
    p = answerSide(id, 'S2', { pick: 0 });
    expect(p.side!.items[1]).toMatchObject({ status: 'answered', answer: 'Calm blue', swatches: ['#ffffff', '#111111', '#2b59c3'] });
    expect(() => answerSide(id, 'S1', {})).toThrow(/Type an answer or pick a suggestion/);
    expect(() => answerSide(id, 'S4', { answer: 'sk-live-abcdefghijklmnopqrstuvwx' })).toThrow(/looks like a key or password/);
    const prepared = answerSide(id, 'S4', { answer: 'done' }).side!.items[3]!;
    expect([prepared.status, prepared.answer, prepared.appliedBy]).toEqual(['answered', 'done', undefined]); // something prepared needs no ticket: the team is simply told
    expect(answerSide(id, 'S3', { skip: true }).side!.items[2]!.status).toBe('skipped');
  });

  it('puts what the owner decided during the build into the product before testing', async () => {
    const id = await start('every_stage');
    let p = await until(id, atTicket);
    answerSide(id, 'S1', { answer: 'Hallo' });
    p = reload(id);
    // Every developer who starts from now on is told.
    expect(p.ownerAnswers!.at(-1)).toMatchObject({ ticketId: 'side:S1', answer: 'A name for the product: Hallo' });
    expect(p.status).toBe('awaiting_approval'); // answering did not approve anything on the owner's behalf
    p = await until(id, (q) => q.stage === 'verify');
    const polish = p.tickets.find((t) => t.kind === 'polish')!;
    expect(polish).toMatchObject({ id: 'T3', title: 'Put your decisions into the product', status: 'done', discipline: 'frontend', examples: [] });
    expect(polish.description).toMatch(/A name for the product: Hallo\n {2}Until now the team used: The working name "Greeter"\./);
    expect(p.runs.filter((r) => r.ticketId === 'T3').map((r) => r.task)).toEqual(expect.arrayContaining(['polish', 'review']));
    expect(p.side).toMatchObject({ polish: 'T3' });
    expect(p.side!.items[0]!.appliedBy).toBe('T3');
    expect(fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8')).toContain('export const NAME = "Hallo";');
    expect(p.runs.filter((r) => r.task === 'persona_test').length).toBeGreaterThan(0); // testing saw the product with the decision in it
    expect(p.runs.findIndex((r) => r.task === 'polish')).toBeLessThan(p.runs.findIndex((r) => r.task === 'persona_test'));
  });

  it('turns a decision made after that point into a request for the next version', async () => {
    const id = await start('autonomous');
    let p = await until(id, never);
    expect(p.status).toBe('done');
    answerSide(id, 'S1', { answer: 'Hallo' });
    p = reload(id);
    expect(p.side!.items[0]!.appliedBy).toBeUndefined(); // no polish ticket was ever needed, so it is planned with the next work
    expect(p.requests).toBeUndefined();
    // Once the decisions have been put in, a later one cannot join them: it becomes a request.
    const second = await start('every_stage');
    await until(second, atTicket);
    answerSide(second, 'S1', { answer: 'Hallo' });
    p = await until(second, (q) => q.stage === 'verify');
    answerSide(second, 'S2', { answer: 'Green and white' });
    p = reload(second);
    expect(p.side!.items[1]!.appliedBy).toBe('C1');
    expect(p.requests).toEqual([expect.objectContaining({ id: 'C1', kind: 'new', status: 'waiting', text: 'Use my decision in the product. Colours: Green and white' })]);
  });

  it('is not made when switched off', async () => {
    saveSettings({ ...getSettings(), sideTasks: false });
    const p = await until(await start('autonomous'), never);
    saveSettings({ ...getSettings(), sideTasks: true });
    expect(p.side).toBeUndefined();
    expect(p.runs.some((r) => r.task === 'side_tasks')).toBe(false);
  });
});
