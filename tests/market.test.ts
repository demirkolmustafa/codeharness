import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

/** Drive a project until `stop` says so. Questions are answered; approvals are given unless `each` handles them. */
async function drive(id: string, stop: (p: Project) => boolean, each?: (p: Project) => Promise<boolean>): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 400; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed' || stop(p)) break;
    if (each && (await each(p))) continue;
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const start = async (flags: string) => (await createProject({ name: 'Market', idea: `A tool that greets people. ${flags}`, autonomy: 'autonomous', demo: true })).id;
const atMap = (p: Project) => p.status === 'awaiting_approval' && !!p.gate?.market;
const atBrief = (p: Project) => p.runs.some((r) => r.task === 'brief' && r.status !== 'running');

describe('looking at the market before the specification', () => {
  beforeAll(() => saveSettings({ ...getSettings(), marketResearch: true }));
  afterAll(() => saveSettings({ ...getSettings(), marketResearch: false }));

  it('waits for the owner\'s first answers, then has three researchers look, and puts the features in front of the owner to sort', async () => {
    const id = await start('');
    await whenSettled(id);
    let p = reload(id);
    expect(p.status).toBe('awaiting_answers');
    expect(p.runs.some((r) => r.task.startsWith('market_'))).toBe(false); // not before the owner has said what they want
    p = await drive(id, atMap);
    expect(p.runs.filter((r) => r.task.startsWith('market_')).map((r) => [r.task, r.role, r.label]).sort()).toEqual([['market_opensource', 'analyst', 'open-source projects'], ['market_practice', 'analyst', 'complaints and good practice'], ['market_products', 'analyst', 'similar products']]);
    expect(p.gate).toMatchObject({ stage: 'discover', market: true, title: 'What similar products do: choose what yours should' });
    expect(p.market!.features.map((f) => [f.id, f.name, f.prevalence, f.suggested])).toEqual([['F1', 'Greeting by name', 'standard', 'now'], ['F2', 'Several languages', 'common', 'later'], ['F3', 'Animated greeting', 'rare', 'no']]);
    // A product the researcher did not list cannot appear in the map, and something that is not a web address is not shown as a source.
    expect(p.market!.features[0]!.products).toEqual(['HelloBot', 'Greetly']);
    expect(p.market!.products[0]!.url).toBeUndefined();
    // Unverified research is never dressed up as verified.
    expect(p.market!.checked).toBe(false);
    expect(p.gate!.summary).toMatch(/\*\*Nothing here was checked against current sources\*\*/);
    expect(p.runs.some((r) => r.task === 'brief')).toBe(false);
  });

  it('uses the owner\'s sorting in every later question and in the brief, and keeps a readable record', async () => {
    const id = await start('[demo:online]');
    let p = await drive(id, atMap);
    expect(p.market!.checked).toBe(true);
    expect(p.gate!.summary).toMatch(/read the products' own pages/);
    await decideGate(id, 'approve', '', undefined, { F2: 'now', F1: 'later' });
    p = await drive(id, atBrief);
    expect(p.market!.features.map((f) => f.decision)).toEqual(['later', 'now', 'no']); // untouched rows keep the suggestion the owner saw
    const doc = fs.readFileSync(path.join(p.workspace, 'docs/market.md'), 'utf8');
    expect(doc).toMatch(/The researchers read each source themselves[\s\S]*\*\*HelloBot\*\* \(\[source\]\(https:\/\/hellobot\.example\)\)[\s\S]*\| Several languages \|[^\n]*\| In the first version \|[\s\S]*\| Animated greeting \|[^\n]*\| Not for us \|[\s\S]*greet-kit[\s\S]*Licence: MIT/);
    const later = p.runs.filter((r) => r.task === 'questions').at(-1)!;
    const prompt = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${later.id}.md`), 'utf8');
    expect(prompt).toMatch(/chose FOR THE FIRST VERSION:\n- Several languages[\s\S]*put off for LATER[\s\S]*- Greeting by name[\s\S]*REFUSED[\s\S]*- Animated greeting[\s\S]*It greets me with the wrong name/);
    expect(buildPrompt('analyst', 'questions', { market: '' })).toMatch(/Use what the market research found/);
  });

  it('does the research again when the owner says what it missed, and manages without a researcher that fails', async () => {
    const id = await start('[demo:lostproducts]');
    let p = await drive(id, (q) => q.runs.some((r) => r.task === 'brief' && r.status !== 'running'));
    // No products means no features to sort, so the owner is not stopped; what was found still informs the questions.
    expect(p.market).toMatchObject({ decided: true, features: [], products: [] });
    expect(p.market!.complaints).toHaveLength(1);
    expect(p.waits!.some((w) => w.what?.startsWith('What similar products do'))).toBe(false);

    const second = await start('');
    p = await drive(second, atMap);
    await decideGate(second, 'changes', 'You missed the biggest competitor.');
    p = await drive(second, atMap);
    expect(p.runs.filter((r) => r.task === 'market_products')).toHaveLength(2);
    expect(p.gate!.market).toBe(true); // the new map is in front of the owner
    expect(p.marketNote).toBeUndefined();
  });

  it('is skipped when switched off', async () => {
    saveSettings({ ...getSettings(), marketResearch: false });
    const p = await drive(await start(''), atBrief);
    saveSettings({ ...getSettings(), marketResearch: true });
    expect(p.runs.some((r) => r.task.startsWith('market_'))).toBe(false);
    expect(p.market).toBeUndefined();
  });
});
