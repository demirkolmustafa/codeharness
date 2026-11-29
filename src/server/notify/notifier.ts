import type { NotifyStatus } from '../../shared/notify.ts';
import crypto from 'node:crypto';
import { subscribe } from '../core/events.ts';
import { listProjects, loadProject } from '../core/store.ts';
import { decideGate } from '../engine/orchestrator.ts';
import { describe } from './describe.ts';
import { readNotify, updateNotify, type Notice } from './store.ts';
import { Telegram, type TgUpdate } from './telegram.ts';

// Tells the owner on Telegram when a project needs them, and carries simple
// decisions back. Three rules:
//  1. A notice is stored before it is sent, and retried until it is sent or
//     no longer true.
//  2. A decision from the phone is applied only if the project is still in
//     exactly the state the notice described.
//  3. Only the one paired chat is listened to.

let fetcher: typeof fetch = fetch;
const client = (token: string) => new Telegram(token, fetcher);
const backoff = (attempts: number) => Math.min(300_000, 5_000 * 2 ** Math.max(0, attempts - 1));
const current = (projectId: string, allowApprove: boolean) => {
  const project = loadProject(projectId);
  return project ? describe(project, allowApprove) : undefined;
};

/** A project changed: if it now needs the owner and they have not been told about this state, queue a notice. */
export function consider(projectId: string): void {
  if (!readNotify().telegram?.chatId) return;
  updateNotify((state) => {
    if (!state.telegram?.chatId) return;
    const d = current(projectId, state.allowApprove);
    // Whatever was waiting to be said about an earlier state is no longer true.
    for (const n of state.outbox) if (n.projectId === projectId && !n.sentAt && !n.dropped && n.key !== d?.key) n.dropped = 'The project moved on before this was sent.';
    if (!d) {
      delete state.notified[projectId];
      return;
    }
    if (state.notified[projectId] === d.key) return;
    state.notified[projectId] = d.key;
    state.outbox.push({ id: crypto.randomBytes(6).toString('hex'), projectId, key: d.key, text: d.text, mode: d.mode, createdAt: new Date().toISOString(), attempts: 0, nextAt: 0 });
  });
}

/** Send whatever is due. Safe to call at any time. */
export async function pump(now = Date.now()): Promise<void> {
  const state = readNotify();
  const tg = state.telegram;
  if (!tg?.chatId) return;
  for (const due of state.outbox.filter((n) => !n.sentAt && !n.dropped && n.nextAt <= now)) {
    if (current(due.projectId, state.allowApprove)?.key !== due.key) {
      updateNotify((s) => { const n = s.outbox.find((x) => x.id === due.id); if (n) n.dropped = 'The project moved on before this was sent.'; });
      continue;
    }
    try {
      const buttons = due.mode === 'approve' ? [{ text: 'Approve', callback_data: `ok:${due.id}` }, { text: 'Request changes', callback_data: `ch:${due.id}` }] : undefined;
      const sent = await client(tg.token).send(tg.chatId, due.text, { buttons, forceReply: due.mode === 'answer' });
      updateNotify((s) => {
        const n = s.outbox.find((x) => x.id === due.id);
        if (!n) return;
        Object.assign(n, { sentAt: new Date().toISOString(), messageId: sent.message_id, error: undefined });
        if (n.mode === 'answer') s.awaiting[String(sent.message_id)] = { noticeId: n.id, kind: 'answer' };
      });
    } catch (err) {
      updateNotify((s) => {
        const n = s.outbox.find((x) => x.id === due.id);
        if (n) Object.assign(n, { attempts: n.attempts + 1, nextAt: now + backoff(n.attempts + 1), error: err instanceof Error ? err.message : String(err) });
      });
    }
  }
}

async function decide(notice: Notice, decision: 'approve' | 'changes', text: string): Promise<string> {
  const state = readNotify();
  if (current(notice.projectId, state.allowApprove)?.key !== notice.key) return 'This is no longer waiting: it was already decided, or the project moved on.';
  const allowed = decision === 'approve' ? (text ? notice.mode === 'answer' : notice.mode === 'approve') : notice.mode === 'approve';
  if (!allowed) return 'This one cannot be decided from here. Open the harness on your computer.';
  try {
    await decideGate(notice.projectId, decision, text);
    return decision === 'changes' ? 'Sent to the team. They will redo the step.' : text ? 'Your answer was passed on. The team continues.' : 'Approved. The team continues.';
  } catch (err) {
    return `That did not work: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Act on one message or button press from Telegram. Exported for tests. */
export async function handleUpdate(u: TgUpdate): Promise<void> {
  const state = readNotify();
  const tg = state.telegram;
  if (!tg) return;
  const api = client(tg.token);
  const chat = u.message?.chat.id ?? u.callback_query?.message?.chat.id;
  if (chat === undefined) return;

  // Pairing: the first chat that sends the code shown in the harness's settings becomes the owner's chat.
  if (!tg.chatId) {
    const said = u.message?.text?.trim();
    if (said && tg.pairingCode && said === tg.pairingCode) {
      updateNotify((s) => { if (s.telegram) Object.assign(s.telegram, { chatId: chat, pairingCode: undefined }); });
      await api.send(chat, 'Connected. I will message you here when a project needs you.');
      // Start from now: projects that finished before today are not announced again.
      updateNotify((s) => { for (const p of listProjects()) if (p.status === 'done') s.notified[p.id] = 'done'; });
      for (const p of listProjects()) consider(p.id);
    }
    return;
  }
  if (chat !== tg.chatId) return; // strangers get no answer at all

  if (u.callback_query) {
    const [verb, id] = (u.callback_query.data ?? '').split(':');
    const notice = state.outbox.find((n) => n.id === id);
    if (!notice) return void (await api.answer(u.callback_query.id, 'This message is too old to act on.'));
    if (verb === 'ch') {
      await api.answer(u.callback_query.id, 'Tell me what should change.');
      const ask = await api.send(chat, 'Reply to this message with what should change, in your own words.', { forceReply: true, replyTo: notice.messageId });
      updateNotify((s) => { s.awaiting[String(ask.message_id)] = { noticeId: notice.id, kind: 'changes' }; });
      return;
    }
    const outcome = await decide(notice, 'approve', '');
    await api.answer(u.callback_query.id, outcome);
    if (notice.messageId) await api.clearButtons(chat, notice.messageId).catch(() => undefined);
    await api.send(chat, outcome, { replyTo: notice.messageId });
    return;
  }

  const text = u.message?.text?.trim();
  if (!u.message || !text) return;
  const waiting = u.message.reply_to_message ? state.awaiting[String(u.message.reply_to_message.message_id)] : undefined;
  const notice = waiting && state.outbox.find((n) => n.id === waiting.noticeId);
  if (waiting && notice) {
    const outcome = await decide(notice, waiting.kind === 'changes' ? 'changes' : 'approve', text);
    updateNotify((s) => { delete s.awaiting[String(u.message!.reply_to_message!.message_id)]; });
    await api.send(chat, outcome, { replyTo: u.message.message_id });
    return;
  }
  const needing = listProjects().map((p) => ({ p, d: describe(p, state.allowApprove) })).filter((x) => x.d && x.p.status !== 'done');
  await api.send(chat, needing.length ? `Waiting for you:\n${needing.map((x) => `• ${x.p.name}: ${x.p.gate?.title ?? x.p.status.replace(/_/g, ' ')}`).join('\n')}\n\nTo answer one, reply to my message about it.` : 'Nothing is waiting for you.');
}

let generation = 0;
async function poll(mine: number): Promise<void> {
  while (mine === generation) {
    const tg = readNotify().telegram;
    if (!tg) return;
    try {
      const updates = await client(tg.token).updates(tg.offset, 25);
      for (const u of updates) {
        // Move past a message before acting on it, so one that keeps failing is not replayed for ever.
        updateNotify((s) => { if (s.telegram) s.telegram.offset = u.update_id + 1; });
        await handleUpdate(u).catch(() => undefined);
      }
    } catch {
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

/** (Re)start listening. Called at start-up and whenever the connection is changed. */
export function restartPolling(): void {
  generation++;
  if (readNotify().telegram) void poll(generation);
}

let started = false;
export function startNotifier(): void {
  if (started) return;
  started = true;
  subscribe((e) => { if (e.type === 'project') { try { consider(e.projectId); } catch { /* a notice is never worth stopping a project for */ } } });
  setInterval(() => void pump().catch(() => undefined), 5_000).unref();
  restartPolling();
}

// ---------- settings ----------

export function notifyStatus(): NotifyStatus {
  const s = readNotify();
  return {
    connected: !!s.telegram,
    botName: s.telegram?.botName,
    paired: !!s.telegram?.chatId,
    pairingCode: s.telegram?.pairingCode,
    allowApprove: s.allowApprove,
    recent: s.outbox.slice(-8).reverse().map((n) => ({ text: n.text.split('\n').slice(0, 2).join(' · '), createdAt: n.createdAt, state: n.sentAt ? 'sent' : n.dropped ? 'dropped' : 'waiting', error: n.error })),
  };
}

export async function connectTelegram(token: string): Promise<NotifyStatus> {
  const t = token.trim();
  if (!/^\d{5,}:[\w-]{20,}$/.test(t)) throw new Error('That does not look like a bot token. BotFather gives one like 123456789:AA… ');
  const me = await client(t).getMe();
  updateNotify((s) => { s.telegram = { token: t, botName: me.username ?? me.first_name, pairingCode: String(crypto.randomInt(100000, 1000000)) }; s.notified = {}; });
  restartPolling();
  return notifyStatus();
}

export function disconnectTelegram(): NotifyStatus {
  updateNotify((s) => { s.telegram = undefined; s.notified = {}; s.awaiting = {}; for (const n of s.outbox) if (!n.sentAt && !n.dropped) n.dropped = 'Telegram was disconnected.'; });
  restartPolling();
  return notifyStatus();
}

export function setAllowApprove(allow: boolean): NotifyStatus {
  updateNotify((s) => { s.allowApprove = allow; });
  return notifyStatus();
}

export async function sendTest(): Promise<NotifyStatus> {
  const tg = readNotify().telegram;
  if (!tg?.chatId) throw new Error('Connect and pair Telegram first.');
  await client(tg.token).send(tg.chatId, 'This is a test from CodeHarness. Messages about your projects will arrive here.');
  return notifyStatus();
}

/** Tests replace the network. */
export function setFetcherForTests(f: typeof fetch): void {
  fetcher = f;
}
