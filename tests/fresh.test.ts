import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
const answer = (p: Project) => submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
async function until(id: string, stop: (p: Project) => boolean): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 300; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed' || stop(p)) break;
    if (p.status === 'awaiting_answers') answer(p);
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '');
  }
  return p;
}
const promptOf = (p: Project, task: string, n = -1) => {
  const run = p.runs.filter((r) => r.task === task).at(n)!;
  return fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${run.id}.md`), 'utf8');
};

describe('starting a new project: competitors first, then features, then the detail, then the vision', () => {
  const before = getSettings();
  beforeAll(() => saveSettings({ ...getSettings(), marketResearch: true, confirmVision: true }));
  afterAll(() => saveSettings({ ...getSettings(), marketResearch: before.marketResearch, confirmVision: before.confirmVision }));

  it('asks first only about competitors and users, and keeps everything else for after the research', async () => {
    const c = await createProject({ name: 'Fresh', idea: 'A tool that greets people. [demo:online]', autonomy: 'autonomous', demo: true });
    await whenSettled(c.id);
    let p = reload(c.id);
    expect(p.status).toBe('awaiting_answers');
    expect(promptOf(p, 'questions')).toMatch(/This first round is only about competitors and users[\s\S]*which similar products or projects the owner already knows/);
    answer(p);
    p = await until(c.id, (q) => !!q.gate?.market);
    // The later rounds are not narrowed, and can draw on the research.
    await decideGate(c.id, 'approve', '');
    p = await until(c.id, (q) => q.runs.filter((r) => r.task === 'questions').length >= 2);
    expect(promptOf(p, 'questions')).not.toMatch(/This first round is only about competitors/);
    expect(promptOf(p, 'questions')).toMatch(/What the market research found/);
  });

  it('shows each competitor with its strengths and weaknesses, and takes the owner\'s own features and the weaknesses to beat', async () => {
    const c = await createProject({ name: 'Fresh', idea: 'A tool that greets people. [demo:online]', autonomy: 'autonomous', demo: true });
    let p = await until(c.id, (q) => !!q.gate?.market);
    expect(p.market!.products.map((x) => [x.name, x.who, x.strengths, x.weaknesses])).toEqual([
      ['HelloBot', 'Owners of small websites.', ['Set up in a minute.'], ['Needs an account.', 'Greets with the wrong name after a change.']],
      ['Greetly', undefined, ['Many languages.'], ['No way to try it without paying.']],
    ]);
    expect(p.gate!.summary).toMatch(/Tick any weakness yours should do better[\s\S]*"Build now", "Later" or "Leave out"[\s\S]*Add features of your own/);
    await decideGate(c.id, 'approve', '', undefined, { F2: 'now' }, { features: ['  Greet by   voice ', 'Greet by voice', 'x'], better: ['W1.2', 'W2.1', 'W9.9', 'nonsense'] });
    p = await until(c.id, (q) => q.runs.filter((r) => r.task === 'questions').length >= 2);
    expect(p.market!.features.at(-1)).toMatchObject({ id: 'M1', name: 'Greet by voice', prevalence: 'own', decision: 'now' });
    expect(p.market!.features.filter((f) => f.prevalence === 'own')).toHaveLength(1); // the duplicate and the one-letter entry are dropped
    expect(p.market!.better).toEqual([{ product: 'HelloBot', text: 'Greets with the wrong name after a change.' }, { product: 'Greetly', text: 'No way to try it without paying.' }]);
    const next = promptOf(p, 'questions');
    expect(next).toMatch(/must do these BETTER[\s\S]*Greets with the wrong name after a change\. \(HelloBot\)/);
    expect(next).toMatch(/Greet by voice \(the owner's own idea; no similar product has it/);
    expect(next).toMatch(/Does well: Set up in a minute\.[\s\S]*Falls short: Needs an account\./);
    const doc = fs.readFileSync(path.join(p.workspace, 'docs/market.md'), 'utf8');
    expect(doc).toMatch(/### HelloBot[\s\S]*\*\*Does well\*\*[\s\S]*\*\*Falls short\*\*[\s\S]*## What this product must do better[\s\S]*\| Greet by voice \|[^\n]*your own idea[^\n]*\| Build now \|/);
  });

  it('says the vision back after the questions, and the owner\'s own wording governs the brief', async () => {
    const c = await createProject({ name: 'Fresh', idea: 'A tool that greets people.', autonomy: 'autonomous', demo: true });
    let p = await until(c.id, (q) => !!q.gate?.vision);
    expect(p.gate).toMatchObject({ stage: 'discover', vision: true, title: 'Did I understand your vision correctly?' });
    expect(p.vision).toMatchObject({ confirmed: false });
    expect(p.vision!.draft).toMatch(/^It is for people who want to greet someone by name\.[\s\S]*Unlike HelloBot, it needs no account\./);
    expect(p.runs.some((r) => r.task === 'brief')).toBe(false); // nothing is written down before the owner confirms
    expect(p.runs.filter((r) => r.task === 'questions').length).toBeGreaterThanOrEqual(2); // it comes after the detailed questions
    // Sent back once: it is written again with what the owner said.
    await decideGate(c.id, 'changes', 'It is for restaurants, not for everyone.');
    p = await until(c.id, (q) => !!q.gate?.vision);
    expect(p.runs.filter((r) => r.task === 'vision')).toHaveLength(2);
    await expect(decideGate(c.id, 'changes', '')).rejects.toThrow(/say what was misunderstood/);
    // Edited and confirmed.
    await decideGate(c.id, 'approve', 'It is for restaurants that want to greet guests by name.');
    p = await until(c.id, (q) => q.runs.some((r) => r.task === 'brief' && r.status !== 'running'));
    expect(p.vision).toMatchObject({ confirmed: true, text: 'It is for restaurants that want to greet guests by name.' });
    expect(promptOf(p, 'brief')).toMatch(/What the product owner confirmed[\s\S]*> It is for restaurants that want to greet guests by name\./);
    expect(p.runs.filter((r) => r.task === 'vision')).toHaveLength(2); // not asked a third time
  });

  it('skips the competitor steps for a project the owner says has none, and the vision check when it is switched off', async () => {
    saveSettings({ ...getSettings(), confirmVision: false });
    const c = await createProject({ name: 'Internal', idea: 'A script for my own files.', autonomy: 'autonomous', demo: true, skipMarket: true });
    await whenSettled(c.id);
    let p = reload(c.id);
    expect(promptOf(p, 'questions')).not.toMatch(/only about competitors/);
    p = await until(c.id, (q) => q.runs.some((r) => r.task === 'brief' && r.status !== 'running'));
    saveSettings({ ...getSettings(), confirmVision: true });
    expect(p.runs.some((r) => r.task.startsWith('market_') || r.task === 'vision')).toBe(false);
    expect(p.market).toBeUndefined();
    expect(buildPrompt('analyst', 'vision', {})).toMatch(/What sets it apart/);
  });
});
