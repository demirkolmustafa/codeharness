import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { createProject, decideGate, retry, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;

async function drive(id: string, stopAt?: RegExp): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 400 && p.status !== 'done' && p.status !== 'failed'; i++) {
    await whenSettled(p.id);
    p = reload(p.id);
    if (stopAt && p.status === 'awaiting_approval' && stopAt.test(p.gate!.title)) return p;
    if (p.status === 'awaiting_answers') submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(p.id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const run = async (flags: string, stopAt?: RegExp) => drive((await createProject({ name: 'Mend', idea: `A tool that greets people. ${flags}`, autonomy: stopAt ? 'every_stage' : 'autonomous', demo: true })).id, stopAt);

describe('a repair during testing that leaves a check failing', () => {
  it('has the QA engineer bring an out-of-date test back in line with its example, and tells the owner', async () => {
    const p = await run('[demo:usability] [demo:staletest]', /^Test report/);
    expect(p.error).toBeUndefined();
    expect(p.verification!.verdict).toBe('pass');
    expect(p.runs.filter((r) => r.task === 'acceptance_repair').map((r) => r.role)).toEqual(['tester']);
    // No developer was sent at a test only the QA engineer may change.
    expect(p.runs.filter((r) => r.label === 'get the checks passing')).toEqual([]);
    expect(p.testRepairs!.flatMap((r) => r.changed)).toEqual([{ test: 'E2 rejecting an empty name', example: 'E2', why: 'It looked for the exact old message; the example only says an error is raised, which is still checked.' }]);
    expect(p.gate!.summary).toMatch(/### Tests the QA engineer updated[\s\S]*\*\*E2 rejecting an empty name\.\*\*/);
    // The improved message stayed, and the test still checks what the example says.
    expect(fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8')).toContain('name is required. Example: greet Ada');
    expect(fs.readFileSync(path.join(p.workspace, 'acceptance/greet.acceptance.test.js'), 'utf8')).toContain("assert.throws(() => greet('   '))");
  });

  it('leaves the test alone and has a developer repair the product when the product is at fault', async () => {
    const p = await run('[demo:usability] [demo:brokenfix]', /^Test report/);
    expect(p.error).toBeUndefined();
    expect(p.testRepairs).toBeUndefined();
    const mending = p.runs.filter((r) => r.label === 'get the checks passing');
    expect(mending.map((r) => r.task)).toEqual(['verify_fix']);
    expect(fs.readFileSync(path.join(p.workspace, 'src/greet.js'), 'utf8')).toContain('Hello, ${name.trim()}!');
  });

  it('stops with the QA engineer\'s finding when repair does not work, and a retry picks the repair up again', async () => {
    let p = await run('[demo:usability] [demo:hopelessfix]');
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/left the project's checks failing, and \d+ rounds? of repair did not get them passing again[\s\S]*The greeting no longer matches the approved example/);
    const before = p.runs.filter((r) => r.task === 'acceptance_repair').length;
    retry(p.id, 'Keep the greeting exactly as the example says.');
    p = await drive(p.id);
    // Retrying does not skip straight to the testers: the broken checks are looked at first.
    expect(p.runs.filter((r) => r.task === 'acceptance_repair').length).toBeGreaterThan(before);
    expect(p.error).toMatch(/The project's checks were failing when testing started/);
  });
});
