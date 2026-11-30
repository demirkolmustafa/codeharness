import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { redact } from '../src/shared/redact.ts';
import type { Project, Ticket } from '../src/shared/types.ts';
import { loadProject } from '../src/server/core/store.ts';
import { buildPrompt } from '../src/server/engine/playbook.ts';
import { notesFor } from '../src/server/engine/runner.ts';
import { createProject, decideGate, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';

const reload = (id: string) => loadProject(id) as Project;
async function run(flags: string, stopAt?: RegExp): Promise<Project> {
  const created = await createProject({ name: 'Notes', idea: `A tool that greets people. ${flags}`, autonomy: stopAt ? 'every_stage' : 'autonomous', demo: true });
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

describe('taking secrets out of what an agent wrote', () => {
  it('removes keys, tokens and named secrets, and leaves ordinary text alone', () => {
    expect(redact('I used API_KEY=sk-test-1234567890abcdefghij while trying.')).toBe('I used API_KEY=<REDACTED> while trying.');
    expect(redact('the password is hunter2secret, then it worked')).toBe('the password is <REDACTED>, then it worked');
    expect(redact('token: "ghp_abcdefghijklmnopqrstuvwxyz0123"')).toBe('token: <REDACTED>');
    expect(redact('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----')).toBe('<REDACTED>');
    const plain = 'Ruled out the name being trimmed twice; see src/greet.js line 4 and test/greet.test.js.';
    expect(redact(plain)).toBe(plain);
  });
});

describe('notes for the next person', () => {
  it('are asked of every developer, and of nobody else', () => {
    for (const role of ['backend', 'frontend', 'devops'] as const) expect(buildPrompt(role, 'implement', {})).toMatch(/Before you finish: leave notes for the next person[\s\S]*What I ruled out/);
    expect(buildPrompt('reviewer', 'review', {})).not.toMatch(/leave notes for the next person/);
  });

  it('are kept with the ticket, without the secret, and handed to whoever works on the same files next', async () => {
    const p = await run('');
    expect(p.status).toBe('done');
    const [t1, t2] = [p.tickets.find((t) => t.id === 'T1')!, p.tickets.find((t) => t.id === 'T2')!];
    expect(t1.notes).toHaveLength(1);
    expect(t1.notes![0]).toMatchObject({ role: 'backend', task: 'implement', ticketId: 'T1' });
    expect(t1.notes![0]!.text).toMatch(/What I ruled out/);
    expect(JSON.stringify(p)).not.toContain('sk-test-1234567890abcdefghij');
    expect(t1.notes![0]!.text).toContain('API_KEY=<REDACTED>');
    // T2 shares the test folder with T1, so its developer is handed T1's notes.
    const forT2 = notesFor(p, { task: 'implement', ticket: { ...t2, notes: undefined } });
    expect(forT2).toMatch(/Notes left for you by those who worked on this before[\s\S]*They are not verified[\s\S]*backend developer who worked on ticket T1/);
    // A ticket planned later for a new version, touching the same code, gets them too.
    const later = { id: 'T10', allowedPaths: ['src/greet.js'], notes: undefined } as unknown as Ticket;
    expect(notesFor(p, { task: 'implement', ticket: later })).toMatch(/ticket T1/);
    // A ticket in another part of the code is not handed them, and neither is a reviewer.
    expect(notesFor(p, { task: 'implement', ticket: { id: 'T11', allowedPaths: ['docs/site/'] } as unknown as Ticket })).toBe('');
    expect(notesFor(p, { task: 'review', ticket: t2 })).toBe('');
  });

  it('are handed to a developer taking over the same ticket after a failed attempt', async () => {
    const p = await run('[demo:stuck]');
    expect(p.status).toBe('failed');
    const t1 = p.tickets.find((t) => t.id === 'T1')!;
    expect(t1.notes!.length).toBeGreaterThan(1);
    expect(t1.notes!.length).toBeLessThanOrEqual(4); // only the latest are kept
    expect(notesFor(p, { task: 'fix', ticket: t1 })).toMatch(/worked on ticket T1[\s\S]*---[\s\S]*worked on ticket T1/);
  });

  it('are handed from one repair to the next, during testing and after the security check', async () => {
    const p = await run('[demo:usability] [demo:brokenfix]', /^Test report/);
    expect(p.error).toBeUndefined();
    const repairs = p.runs.filter((r) => r.task === 'verify_fix');
    expect(repairs.length).toBeGreaterThanOrEqual(2);
    expect(p.repairNotes!.map((n) => [n.task, n.stage, n.ticketId])).toEqual(repairs.map(() => ['verify_fix', 'verify', undefined]));
    const second = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${repairs[1]!.id}.md`), 'utf8');
    expect(second).toMatch(/Notes left for you by those who worked on this before[\s\S]*who worked on the verify stage/);
    const first = fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${repairs[0]!.id}.md`), 'utf8');
    expect(first).not.toMatch(/Notes left for you by those who worked on this before/);
    expect(notesFor(p, { task: 'security_fix' })).toMatch(/verify stage/); // the security repair is handed the testing repairs' notes too
  });
});
