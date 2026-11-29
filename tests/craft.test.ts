import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';
import { prBody } from '../src/server/engine/publish.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function run(flags: string, stopAt?: RegExp): Promise<Project> {
  const created = await createProject({ name: 'Craft', idea: `A tool that greets people. ${flags}`, autonomy: stopAt ? 'every_stage' : 'autonomous', demo: true });
  let p = reload(created.id);
  for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
    await whenSettled(p.id);
    p = reload(p.id);
    if (stopAt && p.status === 'awaiting_approval' && stopAt.test(p.gate!.title)) return p;
    if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}

async function withSettings<T>(change: Partial<ReturnType<typeof getSettings>>, work: () => Promise<T>): Promise<T> {
  const before = getSettings();
  saveSettings({ ...before, ...change });
  try {
    return await work();
  } finally {
    saveSettings({ ...getSettings(), ...Object.fromEntries(Object.keys(change).map((k) => [k, (before as unknown as Record<string, unknown>)[k]])) });
  }
}

describe('two separate reviews', () => {
  it('reviews each ticket once against the specification and once against the standards, and a code smell never holds a ticket back', async () => {
    const p = await run('');
    expect(p.status).toBe('done');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    expect(p.runs.filter((r) => r.ticketId === 'T1' && r.task === 'review')).toHaveLength(1);
    expect(p.runs.filter((r) => r.ticketId === 'T1' && r.task === 'review_standards').map((r) => r.role)).toEqual(['reviewer']);
    // The reviewer called the smell "major"; the harness records it as a note and lets the ticket through.
    expect(t1.standards!.findings).toEqual([{ kind: 'smell', severity: 'minor', rule: 'Mysterious name', file: 'src/greet.js', summary: 'The parameter could say whose name it is.' }]);
    expect(t1.attempts).toBe(1);
  });

  it('sends the ticket back when a documented standard is broken, and passes it once that is put right', async () => {
    const p = await run('[demo:badstyle]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    expect(t1.attempts).toBe(2);
    expect(t1.attemptLog![0]).toMatchObject({ outcome: 'review_changes' });
    expect(t1.attemptLog![0]!.error).toMatch(/give it one named place/);
    expect(t1.review!.verdict).toBe('approve'); // the specification review never objected
    expect(t1.standards!.findings.filter((f) => f.severity === 'major')).toEqual([]);
  });

  it('is one review, covering both questions, when switched off', async () => {
    const p = await withSettings({ twoPartReview: false }, () => run(''));
    expect(p.status).toBe('done');
    expect(p.runs.some((r) => r.task === 'review_standards')).toBe(false);
    expect(p.tickets.every((t) => t.standards === undefined)).toBe(true);
    expect(buildPrompt('reviewer', 'review', { standardsNote: 'Check too that it follows `docs/coding-standards.md`.' })).toMatch(/all of it, and only it\?\*\* Check too that it follows/);
  });
});

describe('before the architect designs', () => {
  it('looks the facts up, has the core designed three ways, and shows the owner which the architect chose', async () => {
    const p = await run('', /^Architecture/);
    expect(p.runs.filter((r) => r.task === 'research')).toHaveLength(1);
    expect(p.runs.filter((r) => r.task === 'interface_design').map((r) => r.label).sort()).toEqual(['easiest for the common case', 'most flexible', 'smallest interface']);
    // Research and the designs come before the design they inform.
    const order = p.runs.map((r) => r.task);
    expect(order.indexOf('research')).toBeLessThan(order.indexOf('architecture'));
    expect(order.lastIndexOf('interface_design')).toBeLessThan(order.indexOf('architecture'));
    expect(p.designs!.options.map((o) => o.direction)).toEqual(['Smallest interface', 'Most flexible', 'Easiest for the common case']);
    expect(p.designs).toMatchObject({ chosen: 1, why: 'One entry point is all this product needs, so every caller stays simple.' });
    expect(p.gate!.summary).toMatch(/### The core of the product was designed 3 ways[\s\S]*\*\*1\. Smallest interface \(chosen\)\.\*\*[\s\S]*Why the architect chose number 1/);
    // Unverified facts are never dressed up as verified ones.
    expect(p.research).toMatchObject({ checked: false });
    expect(p.gate!.summary).toMatch(/\*\*These facts were not checked against current sources\*\*/);
    expect(p.gate!.artifacts).toEqual(expect.arrayContaining(['docs/research.md', 'docs/coding-standards.md']));
    expect(fs.readFileSync(path.join(p.workspace, 'docs/research.md'), 'utf8')).toMatch(/Not checked against current sources/);
  });

  it('says so when the facts were read from their sources', async () => {
    const p = await run('[demo:online]', /^Architecture/);
    expect(p.research!.checked).toBe(true);
    expect(p.gate!.summary).toMatch(/read the current official documentation/);
  });

  it('still compares when one designer fails, and does without a comparison when only one succeeds', async () => {
    let p = await run('[demo:lostdesign] [demo:nochoice]', /^Architecture/);
    expect(p.designs!.options).toHaveLength(2);
    expect(p.designs!.chosen).toBeUndefined();
    expect(p.gate!.summary).toMatch(/did not record which it followed/);
    p = await run('[demo:onedesign]', /^Architecture/);
    expect(p.designs).toBeUndefined();
    expect(p.gate!.summary).not.toMatch(/designed \d ways/);
  });

  it('does neither when both are switched off', async () => {
    const p = await withSettings({ research: false, designTwice: false }, () => run('', /^Architecture/));
    expect(p.runs.some((r) => r.task === 'research' || r.task === 'interface_design')).toBe(false);
    expect(p.research).toBeUndefined();
    expect(p.designs).toBeUndefined();
  });
});

describe('formatting without anyone thinking about it', () => {
  it('runs the project\'s formatter over the files a developer changed, and only those', async () => {
    const p = await run('[demo:format]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const code = fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8');
    expect(code).toContain('export const untidy = "left as typed";\n');
    expect(code).not.toMatch(/[ \t]+$/m);
    expect(p.tickets.every((t) => t.attempts === 1)).toBe(true); // nobody was sent back over formatting
  });

  it('leaves the code as written when the formatter breaks', async () => {
    const p = await run('[demo:badformat]');
    expect(p.status).toBe('done');
    expect(fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8')).toContain('export const untidy = "left as typed";   \n');
  });
});

describe('a map and a picture', () => {
  it('gives every project a short map for the next agent, which the writer may keep up to date', async () => {
    const p = await run('');
    expect(fs.readFileSync(path.join(p.workspace, 'AGENTS.md'), 'utf8')).toMatch(/docs\/coding-standards\.md/);
    expect(buildPrompt('backend', 'implement', {})).toMatch(/Read `AGENTS\.md` if it exists/);
  });

  it('shows a structure improvement as a before and after picture, with how strong the case is', async () => {
    const p = await run('[demo:refactor]', /possible improvement/);
    expect(p.refactoring!.candidates[0]).toMatchObject({ strength: 'strong', before: ['Greeting: builds the text and decides what a valid name is'], after: ['Greeting: builds the text', 'Name rule: decides what a valid name is'] });
    expect(p.refactoring!.candidates[1]!.before).toBeUndefined(); // older answers without a picture still work
  });

  it('writes pull request text with a picture, the evidence and the danger of merging', async () => {
    const p = await run('[demo:sensitive]');
    const body = prBody(p);
    expect(body).toMatch(/## Summary\n\n```text\nCraft\n[├└]── /);
    expect(body).toMatch(/\*\*After:\*\* 3 of 3 approved example\(s\) are proven by a passing test, and these checks pass on a clean copy: test, acceptance/);
    expect(body).toMatch(/2 of 2 also had a separate review of how the code is written/);
    expect(body).toMatch(/## Merge Danger\n\n\*\*Door:\*\* two-way[\s\S]*\*\*Blast Radius:\*\* Moderate\n\n1 ticket\(s\) touch login, permissions, payments or personal data: Command-line entry/);
  });
});

describe('the instructions agents are given', () => {
  it('keep one copy of each shared passage and pull it in where needed', () => {
    const implement = buildPrompt('backend', 'implement', { ticketId: 'T1' });
    const fix = buildPrompt('backend', 'fix', { ticketId: 'T1' });
    for (const prompt of [implement, fix]) {
      expect(prompt).toMatch(/\*\*When the ticket cannot be finished within these limits, stop and ask\.\*\*/);
      expect(prompt).toMatch(/## How this team shapes code: deep modules/);
      expect(prompt).toMatch(/## What a good test is on this team/);
      expect(prompt).not.toMatch(/\{\{include:/);
      expect(prompt).toMatch(/Never ask for a password, an API key or any other secret/);
    }
    expect(fix).toMatch(/\[DEBUG-T1\]/);
    expect(buildPrompt('tester', 'acceptance', {})).toMatch(/Take every expected value from the example itself/);
    expect(buildPrompt('reviewer', 'review_standards', {})).toMatch(/\*\*Speculative generality\*\*/);
    expect(buildPrompt('planner', 'plan', {})).toMatch(/add the new form beside the old/);
    expect(buildPrompt('advisor', 'diagnose', {})).toMatch(/List three to five possible causes before judging any/);
  });
});

describe('every instruction file', () => {
  const dir = path.resolve(__dirname, '../playbook');
  const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');
  const tasks = fs.readdirSync(path.join(dir, 'tasks')).filter((f) => f.endsWith('.md'));

  it('tells the agent when the task is finished', () => {
    const without = tasks.filter((f) => !/Done when|\{\{include:repair\}\}/.test(read(`tasks/${f}`)));
    expect(without).toEqual([]);
    expect(read('reference/repair.md')).toMatch(/Done when/);
  });

  it('pulls in only shared passages that exist', () => {
    const names = [...tasks.map((f) => `tasks/${f}`), ...fs.readdirSync(path.join(dir, 'roles')).map((f) => `roles/${f}`)].flatMap((rel) => [...read(rel).matchAll(/\{\{include:([\w-]+)\}\}/g)].map((m) => m[1]!));
    expect(names.length).toBeGreaterThan(10);
    for (const name of new Set(names)) expect(fs.existsSync(path.join(dir, 'reference', `${name}.md`)), name).toBe(true);
  });
});
