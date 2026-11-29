import { afterEach, describe, expect, it } from 'vitest';
import { buildPrompt, listGuidelines, loadPersonas, readGuideline, resetGuideline, saveGuideline } from '../src/server/engine/playbook.ts';

afterEach(() => {
  for (const g of listGuidelines().filter((e) => e.edited)) resetGuideline(g.kind, g.name);
});

describe('the agents\' guidelines, as the owner sees and changes them', () => {
  it('lists every instruction file with a readable name, none changed to begin with', () => {
    const all = listGuidelines();
    expect(all.find((g) => g.kind === 'roles' && g.name === 'backend')).toEqual({ kind: 'roles', name: 'backend', title: 'Backend developer', edited: false });
    expect(all.find((g) => g.kind === 'tasks' && g.name === 'implement')!.title).toBe('Implement ticket …');
    expect(new Set(all.map((g) => g.kind))).toEqual(new Set(['roles', 'tasks', 'reference', 'personas', 'style']));
    expect(all.some((g) => g.edited)).toBe(false);
  });

  it('gives agents the owner\'s version from then on, and the original again after a reset', () => {
    const before = readGuideline('roles', 'planner');
    const mine = `${before.text}\n- Always plan a ticket for a dark mode.\n`;
    const saved = saveGuideline('roles', 'planner', mine);
    expect(saved).toMatchObject({ edited: true, original: before.original });
    expect(buildPrompt('planner', 'plan', {})).toContain('Always plan a ticket for a dark mode.');
    expect(listGuidelines().filter((g) => g.edited).map((g) => g.name)).toEqual(['planner']);
    expect(resetGuideline('roles', 'planner').edited).toBe(false);
    expect(buildPrompt('planner', 'plan', {})).not.toContain('dark mode');
  });

  it('reaches every agent that shares a rule, and the testers\' personas', () => {
    saveGuideline('reference', 'tests', `${readGuideline('reference', 'tests').text}\n- Every test file starts with a one-line summary.\n`);
    for (const role of ['backend', 'frontend', 'tester'] as const) expect(buildPrompt(role, 'implement', {})).toContain('one-line summary');
    const persona = listGuidelines().find((g) => g.kind === 'personas')!;
    saveGuideline('personas', persona.name, `${readGuideline('personas', persona.name).text}\nThey are always in a hurry.\n`);
    expect(loadPersonas().some((p) => p.text.includes('always in a hurry'))).toBe(true);
  });

  it('refuses a version that drops a marker the harness fills in, or adds one it cannot fill', () => {
    const task = readGuideline('tasks', 'implement');
    expect(task.markers).toEqual(expect.arrayContaining(['{{ticketId}}', '{{ticketExamples}}', '{{include:escalation}}']));
    expect(() => saveGuideline('tasks', 'implement', task.text.replace('{{ticketExamples}}', ''))).toThrow(/These markers were removed[\s\S]*\{\{ticketExamples\}\}/);
    expect(() => saveGuideline('tasks', 'implement', `${task.text}\n{{secretThing}}`)).toThrow(/not ones the harness can fill here: \{\{secretThing\}\}/);
    expect(() => saveGuideline('tasks', 'implement', `${task.text}\n{{include:nothing-here}}`)).toThrow(/not ones the harness can fill/);
    // Pulling in another shared rule that exists is allowed.
    expect(saveGuideline('tasks', 'implement', `${task.text}\n{{include:tests}}`).edited).toBe(true);
    expect(() => saveGuideline('roles', 'planner', '  ')).toThrow(/nearly empty/);
    expect(readGuideline('roles', 'planner').edited).toBe(false);
  });

  it('stores nothing when the text is the original, and reaches no file outside the guidelines', () => {
    const g = readGuideline('roles', 'writer');
    expect(saveGuideline('roles', 'writer', g.original).edited).toBe(false);
    for (const [kind, name] of [['roles', '../../package'], ['secrets', 'x'], ['roles', 'no-such-role'], ['roles', 'a/b']]) {
      expect(() => readGuideline(kind!, name!)).toThrow(/no such guideline/);
      expect(() => saveGuideline(kind!, name!, 'some text that is long enough to pass')).toThrow(/no such guideline/);
    }
  });
});
