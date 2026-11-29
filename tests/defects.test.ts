import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { candidates, chooseMutants, isProductCode } from '../src/server/engine/mutation.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function run(flags: string, stopAt?: RegExp): Promise<Project> {
  const created = await createProject({ name: 'Defects', idea: `A tool that greets people. ${flags}`, autonomy: stopAt ? 'every_stage' : 'autonomous', demo: true });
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

describe('deliberate faults', () => {
  it('finds lines of real code where a small swap means the opposite, and leaves comments, imports and text alone', () => {
    const code = [
      "import { a } from './a.js';",
      '// if (x === 1) is only a comment',
      'export function check(n, name) {',
      '  if (n >= 10 && name !== "") return true;',
      '  const label = "a === b";',
      '  const add = (x) => x + 1;',
      '  return false;',
      '}',
    ].join('\n');
    const found = candidates('src/check.js', code);
    expect(found.map((m) => [m.line, m.change])).toEqual([[4, '!== became ==='], [6, '+ became -'], [7, 'false became true']]);
    expect(found[0]!.mutated).toBe('  if (n >= 10 && name === "") return true;');
    expect(candidates('x.py', 'def ok(n):\n    return n > 3 and True\n').map((m) => m.change)).toEqual(['True became False']);
  });

  it('only touches product code, and spreads a few faults over the files', () => {
    expect(['src/a.ts', 'app/models.py', 'cmd/main.go'].every(isProductCode)).toBe(true);
    expect(['test/a.test.js', 'src/a.spec.ts', 'acceptance/x.js', 'vite.config.ts', 'src/types.d.ts', 'README.md', 'scripts/check-architecture.mjs', '.harness/checks.json'].some(isProductCode)).toBe(false);
    const files = ['a', 'b', 'c', 'd'].map((n) => ({ file: `src/${n}.js`, text: 'const t = true;\nconst u = x === y;\nconst v = p && q;\n' }));
    const picked = chooseMutants(files, 4);
    expect(picked).toHaveLength(4);
    expect(new Set(picked.map((m) => m.file)).size).toBe(4);
  });

  it('has the developer sharpen the tests when a fault goes unnoticed, and tries the fault again', async () => {
    const p = await run('[demo:weaktests]');
    expect(p.error).toBeUndefined();
    expect(p.status).toBe('done');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    expect(t1.mutation!.tested).toBeGreaterThan(0);
    expect(t1.mutation).toMatchObject({ unnoticed: [], strengthened: 1 }); // caught once the test existed
    const sharpen = p.runs.filter((r) => r.label === 'sharpen the tests');
    expect(sharpen.map((r) => [r.ticketId, r.task])).toEqual([['T1', 'fix']]);
    expect(fs.existsSync(path.join(p.workspace, 'test/limits.test.js'))).toBe(true);
    // It did not count as a failed attempt, and the ticket was reviewed once, on the final content.
    expect(t1.attempts).toBe(1);
    expect(p.runs.filter((r) => r.ticketId === 'T1' && r.task === 'review')).toHaveLength(1);
  });

  it('adds nothing when the tests already notice every fault, and can be switched off', async () => {
    let p = await run('');
    expect(p.tickets.find((t) => t.id === 'T1')!.mutation).toMatchObject({ unnoticed: [] });
    expect(p.tickets.find((t) => t.id === 'T1')!.mutation!.tested).toBeGreaterThan(0);
    expect(p.runs.some((r) => r.label === 'sharpen the tests')).toBe(false);
    saveSettings({ ...getSettings(), mutationTesting: false });
    p = await run('[demo:weaktests]');
    saveSettings({ ...getSettings(), mutationTesting: true });
    expect(p.status).toBe('done');
    expect(p.tickets.every((t) => t.mutation === undefined)).toBe(true);
  });
});

describe('thinking like an attacker before building', () => {
  it('writes the threats and their protections in the Architect stage and puts them in front of the owner', async () => {
    const p = await run('', /^Architecture/);
    expect(p.threats!.threats).toEqual([{ id: 'TH1', title: 'A very long name stalls the tool', who: 'Anyone who can run it', how: 'Passes a name of a million characters.', harm: 'The tool hangs for everyone using it.', severity: 'medium', protection: 'Refuse a name longer than 200 characters before it is used.' }]);
    expect(p.gate!.summary).toMatch(/### How it could be attacked[\s\S]*1 way this product could be attacked[\s\S]*What stops it: Refuse a name longer than 200 characters/);
    expect(p.gate!.artifacts).toContain('docs/threat-model.md');
    expect(p.runs.filter((r) => r.task === 'threat_model').map((r) => r.role)).toEqual(['security']);
    expect(p.runs.some((r) => r.task === 'plan')).toBe(false); // before the work is cut into tickets
  });
});

describe('architecture rules as a check', () => {
  it('runs the project\'s own architecture check on every ticket, and a broken rule fails the ticket like any other check', async () => {
    let p = await run('[demo:archcheck]');
    expect(p.status).toBe('done');
    expect(p.tickets.every((t) => t.checks!.map((c) => c.name).includes('architecture'))).toBe(true);
    p = await run('[demo:archbroken]');
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/architecture[\s\S]*src\/cli\.js reads stored data directly \(rule 1\)/);
  });

  it('is simply absent for a project whose architect wrote none', async () => {
    const p = await run('');
    expect(p.tickets.every((t) => !t.checks!.map((c) => c.name).includes('architecture'))).toBe(true);
  });
});
