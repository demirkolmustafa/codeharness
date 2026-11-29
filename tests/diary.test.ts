import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';
import { diaryOf, readDiary } from '../src/server/engine/runner.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

describe('a tester\'s diary, for an owner who does not read code', () => {
  it('keeps only the plain lines, whatever else is in the file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diary-'));
    expect(readDiary(dir)).toEqual([]);
    fs.mkdirSync(path.join(dir, '.harness/tmp'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.harness/tmp/diary.md'), '# notes\nTRY: Saving my key.\n- saw: It was saved.\n* PROBLEM :  The screen did not say so.  \nnpm ERR! something\nTRY:\n');
    expect(readDiary(dir)).toEqual([{ kind: 'try', text: 'Saving my key.' }, { kind: 'saw', text: 'It was saved.' }, { kind: 'problem', text: 'The screen did not say so.' }]);
  });

  it('is asked of the testers, and kept with each of their runs', async () => {
    for (const [role, task] of [['persona_tester', 'persona_test'], ['ux_tester', 'ux_test'], ['tester', 'docs_check'], ['pentester', 'pentest']] as const) expect(buildPrompt(role, task, {})).toMatch(/Keep a diary the product owner can follow/);
    expect(buildPrompt('backend', 'implement', {})).not.toMatch(/Keep a diary/);
    const created = await createProject({ name: 'Diary', idea: 'A tool that greets people.', autonomy: 'autonomous', demo: true });
    let p = reload(created.id);
    for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
      await whenSettled(p.id);
      p = reload(p.id);
      if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
      else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
    }
    expect(p.status).toBe('done');
    const everyday = p.runs.find((r) => r.task === 'persona_test' && r.label === 'Everyday user')!;
    expect(everyday.diary).toEqual([
      { kind: 'try', text: 'Asking for a greeting as Everyday user.' },
      { kind: 'saw', text: 'It answered "Hello, Ada!" straight away.' },
      { kind: 'problem', text: 'The message for a missing name gives no example.' },
    ]);
    expect(diaryOf(p, everyday.id)).toEqual(everyday.diary);
    // Agents that keep no diary have none, and one tester's diary does not leak into another's run.
    expect(p.runs.filter((r) => r.task === 'implement').every((r) => r.diary === undefined)).toBe(true);
    expect(p.runs.filter((r) => r.task === 'persona_test').every((r) => r.diary![0]!.text.endsWith(`${r.label}.`))).toBe(true);
  });
});
