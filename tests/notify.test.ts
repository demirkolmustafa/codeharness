import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe as group, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { HOME, loadProject } from '../src/server/core/store.ts';
import { createProject, submitAnswers, whenSettled } from '../src/server/engine/orchestrator.ts';
import { describe, plain } from '../src/server/notify/describe.ts';
import { connectTelegram, consider, handleUpdate, notifyStatus, pump, setFetcherForTests, whenConsulted } from '../src/server/notify/notifier.ts';
import { readNotify, updateNotify } from '../src/server/notify/store.ts';

const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
let calls: { method: string; body: any }[] = [];
let down = false;
let nextId = 100;
const telegram = (async (url: string, init: { body: string }) => {
  if (down) throw new Error(`connect failed to ${url}`);
  const method = String(url).split('/').pop()!;
  const body = JSON.parse(init.body);
  calls.push({ method, body });
  const result = method === 'getMe' ? { username: 'my_harness_bot' } : method === 'sendMessage' ? { message_id: nextId++ } : true;
  return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
}) as unknown as typeof fetch;
const sent = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.body);

async function projectAtFirstApproval(flags = ''): Promise<Project> {
  let p = await createProject({ name: 'Greeter', idea: `A greeting tool. ${flags}`, autonomy: 'every_stage', demo: true });
  await whenSettled(p.id);
  for (let i = 0; i < 6 && loadProject(p.id)!.status === 'awaiting_answers'; i++) {
    p = loadProject(p.id)!;
    await submitAnswers(p.id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'yes'])), false);
    await whenSettled(p.id);
  }
  return loadProject(p.id)!;
}

async function paired(): Promise<void> {
  await connectTelegram(TOKEN);
  await handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 555 }, text: readNotify().telegram!.pairingCode! } });
  calls = [];
}

group('telegram notices', () => {
  beforeEach(() => {
    fs.rmSync(path.join(HOME, 'notify.json'), { force: true });
    calls = [];
    down = false;
    setFetcherForTests(telegram);
  });

  it('turns an approval into plain text and decides what a phone may do with it', () => {
    expect(plain('### What this is\n\n- **One** thing in `code`.')).toBe('WHAT THIS IS\n\n• One thing in code.');
    const base = { id: 'p', name: 'Shop', status: 'awaiting_approval', stage: 'plan', runs: [], questions: [] } as unknown as Project;
    const gate = { stage: 'plan', title: 'Ticket plan', summary: '### What this is\n\n- Six tickets.', artifacts: [] };
    expect(describe({ ...base, gate } as Project, true)).toMatchObject({ mode: 'approve' });
    expect(describe({ ...base, gate } as Project, false)!.mode).toBe('view');
    expect(describe({ ...base, gate: { ...gate, reasons: ['sensitive'] } } as Project, true)!.mode).toBe('view');
    expect(describe({ ...base, gate: { ...gate, escalation: { kind: 'new_dependency', reason: 'r', proposal: 'p' } } } as Project, true)!.mode).toBe('view');
    const q = describe({ ...base, gate: { ...gate, escalation: { kind: 'question', reason: 'r', proposal: '', questions: [{ question: 'Which model?', example: 'x/y' }] } } } as Project, true)!;
    expect(q.mode).toBe('answer');
    expect(q.text).toContain('1. Which model? (for example: x/y)');
    expect(describe({ ...base, status: 'running', gate: undefined } as Project, true)).toBeUndefined();
  });

  it('listens only to the chat that sent the pairing code, and never reveals the token', async () => {
    await expect(connectTelegram('nonsense')).rejects.toThrow(/bot token/);
    const status = await connectTelegram(TOKEN);
    expect(status).toMatchObject({ connected: true, paired: false, botName: 'my_harness_bot' });
    expect(JSON.stringify(status)).not.toContain('AAAA');
    expect(fs.statSync(path.join(HOME, 'notify.json')).mode & 0o777).toBe(0o600);
    await handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 666 }, text: '000000' } });
    expect(notifyStatus().paired).toBe(false);
    await handleUpdate({ update_id: 2, message: { message_id: 2, chat: { id: 555 }, text: status.pairingCode! } });
    expect(notifyStatus()).toMatchObject({ paired: true, pairingCode: undefined });
    calls = [];
    await handleUpdate({ update_id: 3, message: { message_id: 3, chat: { id: 666 }, text: 'hello' } }); // a stranger
    expect(calls).toEqual([]);
    down = true;
    await expect(connectTelegram(TOKEN)).rejects.toThrow(/^Telegram could not be reached \(Error\)\.$/); // the address, which holds the token, is not repeated
  });

  it('stores a notice first, retries it while Telegram is down, and sends it exactly once', async () => {
    await paired();
    const p = await projectAtFirstApproval();
    consider(p.id);
    consider(p.id); // told once per state
    expect(readNotify().outbox.filter((n) => n.projectId === p.id)).toHaveLength(1);
    down = true;
    await pump(1000);
    const waiting = readNotify().outbox.at(-1)!;
    expect(waiting).toMatchObject({ attempts: 1, nextAt: 6000 });
    expect(waiting.error).not.toContain(TOKEN);
    down = false;
    await pump(2000); // too early
    expect(sent()).toHaveLength(0);
    await pump(7000);
    await pump(8000);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ chat_id: 555 });
    expect(sent()[0].text).toMatch(/^Greeter \(demo\)\nProduct brief\n\nWHAT THIS IS/);
    expect(sent()[0].reply_markup.inline_keyboard[0].map((b: any) => b.text)).toEqual(['Approve', 'Request changes']);
  });

  it('applies an approval from the phone only while the project is still in that state', async () => {
    await paired();
    const p = await projectAtFirstApproval();
    consider(p.id);
    await pump();
    const notice = readNotify().outbox.at(-1)!;
    await handleUpdate({ update_id: 5, callback_query: { id: 'cb1', data: `ok:${notice.id}`, message: { message_id: notice.messageId!, chat: { id: 555 } } } });
    await whenSettled(p.id);
    expect(loadProject(p.id)!.stage).not.toBe('discover');
    expect(sent().at(-1)!.text).toBe('Approved. The team continues.');
    // The same button pressed again is about a state that has passed.
    const stage = loadProject(p.id)!.stage;
    await handleUpdate({ update_id: 6, callback_query: { id: 'cb2', data: `ok:${notice.id}`, message: { message_id: notice.messageId!, chat: { id: 555 } } } });
    await whenSettled(p.id);
    expect(sent().at(-1)!.text).toMatch(/no longer waiting/);
    expect(loadProject(p.id)!.stage).toBe(stage);
  });

  it('takes "request changes" as a typed reply, and refuses to decide a hard stop from the phone', async () => {
    await paired();
    const p = await projectAtFirstApproval();
    consider(p.id);
    await pump();
    const notice = readNotify().outbox.at(-1)!;
    await handleUpdate({ update_id: 7, callback_query: { id: 'cb', data: `ch:${notice.id}`, message: { message_id: notice.messageId!, chat: { id: 555 } } } });
    const ask = sent().at(-1)!;
    expect(ask.reply_markup).toEqual({ force_reply: true });
    const runs = loadProject(p.id)!.runs.length;
    await handleUpdate({ update_id: 8, message: { message_id: 9, chat: { id: 555 }, text: 'Make it friendlier.', reply_to_message: { message_id: nextId - 1 } } });
    await whenSettled(p.id);
    expect(sent().at(-1)!.text).toMatch(/redo the step/);
    expect(loadProject(p.id)!.runs.length).toBeGreaterThan(runs);
    // A notice that only announces cannot be approved, even if someone forges the button.
    updateNotify((s) => { const n = s.outbox.at(-1)!; n.mode = 'view'; n.key = describe(loadProject(p.id)!, true)!.key; });
    const forged = readNotify().outbox.at(-1)!;
    const before = loadProject(p.id)!.runs.length;
    await handleUpdate({ update_id: 9, callback_query: { id: 'cb3', data: `ok:${forged.id}`, message: { message_id: 1, chat: { id: 555 } } } });
    expect(sent().at(-1)!.text).toMatch(/cannot be decided from here/);
    expect(loadProject(p.id)!.runs.length).toBe(before);
  });

  it('puts a message to the advisor and sends its answer and options back, with buttons only for what a phone may decide', async () => {
    await paired();
    const p = await projectAtFirstApproval();
    const others = (await import('../src/server/core/store.ts')).listProjects().filter((x) => x.id !== p.id && x.status !== 'done');
    await handleUpdate({ update_id: 20, message: { message_id: 30, chat: { id: 555 }, text: '/status' } });
    expect(sent().at(-1)!.text).toMatch(/Any other message you send me is put to your advisor/);

    // With other projects open, it has to ask which one is meant; alone, it goes straight ahead.
    await handleUpdate({ update_id: 21, message: { message_id: 31, chat: { id: 555 }, text: 'What should I do here?' } });
    if (others.length > 0) {
      const which = sent().at(-1)!;
      expect(which.text).toBe('Which project is this about?');
      const rows = which.reply_markup.inline_keyboard as { text: string; callback_data: string }[][];
      const mine = rows.findIndex((r) => r[0]!.text === 'Greeter' && readNotify().pendingQuestion!.projects[Number(r[0]!.callback_data.split(':')[1])] === p.id);
      expect(mine).toBeGreaterThanOrEqual(0);
      await handleUpdate({ update_id: 22, callback_query: { id: 'cbp', data: rows[mine]![0]!.callback_data, message: { message_id: 1, chat: { id: 555 } } } });
    }
    expect(sent().some((m) => /^Asking your advisor about Greeter/.test(m.text))).toBe(true);
    await whenConsulted();
    const answer = sent().at(-1)!;
    expect(answer.text).toMatch(/^Greeter: your advisor\n\nWHAT IS GOING ON[\s\S]*YOUR OPTIONS\n\n1\. Go on as proposed \u2014 recommended/);
    expect(answer.text).toContain('The team would be told: \u201cProceed.\u201d');
    const buttons = (answer.reply_markup.inline_keyboard as { text: string; callback_data: string }[][]).map((r) => r[0]!);
    expect(buttons.map((b) => b.text)).toEqual(['1. Approve: Go on as proposed', '4. Send back: Send it back']); // the two that are not possible here have no button
    expect(buttons.every((b) => Buffer.byteLength(b.callback_data) <= 64)).toBe(true);
    expect(loadProject(p.id)!.advisor!.map((m) => m.from)).toEqual(['owner', 'advisor']); // the same conversation as in the harness

    // Pressing an option carries it out once.
    const stage = loadProject(p.id)!.stage;
    await handleUpdate({ update_id: 23, callback_query: { id: 'cbo', data: buttons[0]!.callback_data, message: { message_id: 77, chat: { id: 555 } } } });
    await whenSettled(p.id);
    expect(sent().at(-1)!.text).toBe('Done: Go on as proposed. The team continues.');
    expect(loadProject(p.id)!.stage).not.toBe(stage);
    await handleUpdate({ update_id: 24, callback_query: { id: 'cbo2', data: buttons[0]!.callback_data, message: { message_id: 77, chat: { id: 555 } } } });
    expect(sent().at(-1)!.text).toMatch(/cannot be decided from here|did not work/);
  });

  it('never lets the phone carry out an advisor option on a hard stop or with approvals switched off', async () => {
    await paired();
    const p = await projectAtFirstApproval();
    updateNotify((s) => { s.allowApprove = false; });
    consider(p.id);
    await pump();
    const notice = readNotify().outbox.at(-1)!;
    expect(sent().at(-1)!.reply_markup.inline_keyboard).toEqual([[{ text: 'Ask my advisor', callback_data: `ad:${notice.id}` }]]);
    await handleUpdate({ update_id: 30, callback_query: { id: 'cba', data: `ad:${notice.id}`, message: { message_id: notice.messageId!, chat: { id: 555 } } } });
    await whenConsulted();
    const answer = sent().at(-1)!;
    expect(answer.text).toContain('(decide this one on your computer)');
    expect(answer.reply_markup).toBeUndefined();
    const advice = loadProject(p.id)!.advisor!.at(-1)!;
    const stage = loadProject(p.id)!.stage;
    await handleUpdate({ update_id: 31, callback_query: { id: 'cbf', data: `op:${advice.id}:0`, message: { message_id: 1, chat: { id: 555 } } } }); // a forged button
    expect(sent().at(-1)!.text).toMatch(/cannot be decided from here/);
    expect(loadProject(p.id)!.stage).toBe(stage);
  });
});

