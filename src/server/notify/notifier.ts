import type { NotifyStatus } from '../../shared/notify.ts';
import crypto from 'node:crypto';
import { subscribe } from '../core/events.ts';
import { listProjects, loadProject } from '../core/store.ts';
import { actOnAdvice, askAdvisor, availableActions, stateKey, whenAdvised } from '../engine/advisor.ts';
import { decideGate } from '../engine/orchestrator.ts';
import { describe, plain } from './describe.ts';
import { readNotify, updateNotify, type Notice } from './store.ts';
import { Telegram, type Button, type TgUpdate } from './telegram.ts';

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
      const ask = { text: 'Ask my advisor', callback_data: `ad:${due.id}` };
      // A message that waits for a typed reply cannot carry buttons as well.
      const buttons = due.mode === 'approve' ? [[{ text: 'Approve', callback_data: `ok:${due.id}` }, { text: 'Request changes', callback_data: `ch:${due.id}` }], [ask]] : due.mode === 'view' && due.key !== 'done' ? [[ask]] : undefined;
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

const clipText = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text);
const PHONE_LABEL = { approve: 'Approve', decline: 'Send back', retry: 'Retry' } as const;

/**
 * Put a question to the advisor for the owner, and send the answer to the chat
 * when it is ready. The same conversation appears in the harness. From the
 * phone an option can be carried out only where a plain approval could be;
 * changing the specification is always done on the computer.
 */
async function consult(api: Telegram, chat: number, projectId: string, question: string, replyTo?: number): Promise<void> {
  let name: string;
  try {
    name = askAdvisor(projectId, question).name;
  } catch (err) {
    await api.send(chat, err instanceof Error ? err.message : String(err), { replyTo });
    return;
  }
  await api.send(chat, `Asking your advisor about ${name}. It reads the project first, so this can take a few minutes.`, { replyTo });
  // The answer is sent when it is ready; other messages are handled in the meantime.
  const work = deliverAdvice(api, chat, projectId).catch(() => undefined).finally(() => consulting.delete(work));
  consulting.add(work);
}

const consulting = new Set<Promise<void>>();
/** Resolves when every advisor answer under way has been sent (used by tests). */
export const whenConsulted = async (): Promise<void> => { while (consulting.size) await Promise.all([...consulting]); };

async function deliverAdvice(api: Telegram, chat: number, projectId: string): Promise<void> {
  await whenAdvised(projectId);
  const project = loadProject(projectId);
  const answer = project?.advisor?.at(-1);
  if (!project || !answer || answer.from !== 'advisor') return;
  const state = readNotify();
  const phoneMode = describe(project, state.allowApprove)?.mode;
  const can = new Set(availableActions(project));
  const usable = (action: string): action is keyof typeof PHONE_LABEL =>
    state.allowApprove && answer.stateKey === stateKey(project) && can.has(action as never) && ((phoneMode === 'approve' && (action === 'approve' || action === 'decline')) || (action === 'retry' && project.status === 'failed'));
  const options = answer.options ?? [];
  const buttons: Button[][] = [];
  const lines = options.map((o, i) => {
    const onPhone = usable(o.action);
    if (onPhone) buttons.push([{ text: `${i + 1}. ${PHONE_LABEL[o.action as keyof typeof PHONE_LABEL]}: ${clipText(o.title, 34)}`, callback_data: `op:${answer.id}:${i}` }]);
    const where = o.action === 'none' ? '' : onPhone ? '' : ' (decide this one on your computer)';
    return `${i + 1}. ${o.title}${o.recommended ? ' \u2014 recommended' : ''}${where}\n${o.explanation}${o.note && o.action !== 'none' ? `\nThe team would be told: \u201c${clipText(o.note, 300)}\u201d` : ''}`;
  });
  const text = `${project.name}: your advisor\n\n${clipText(plain(answer.text), 2600)}${lines.length ? `\n\nYOUR OPTIONS\n\n${lines.join('\n\n')}` : ''}`;
  // The answer is also in the harness, so a few tries here are enough.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await api.send(chat, text, { buttons });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

/** Which project a question with no other clue is about, or the choice to offer. */
function projectFor(state: ReturnType<typeof readNotify>): { id?: string; choices: { id: string; name: string }[] } {
  const all = listProjects();
  const needing = all.filter((p) => p.status !== 'done' && describe(p, state.allowApprove));
  const open = all.filter((p) => p.status !== 'done');
  const pick = needing.length === 1 ? needing[0] : open.length === 1 ? open[0] : all.length === 1 ? all[0] : undefined;
  return { id: pick?.id, choices: (open.length ? open : all).slice(0, 8).map((p) => ({ id: p.id, name: p.name })) };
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
    const [verb, id, extra] = (u.callback_query.data ?? '').split(':');
    if (verb === 'pj') {
      // The owner said which project their question is about.
      const pending = state.pendingQuestion;
      const projectId = pending?.projects[Number(id)];
      updateNotify((s) => { s.pendingQuestion = undefined; });
      await api.answer(u.callback_query.id, projectId ? 'Asking your advisor.' : 'I no longer have the question. Send it again.');
      if (pending && projectId) await consult(api, chat, projectId, pending.text);
      return;
    }
    if (verb === 'op') {
      // One of the advisor's options. The same limits apply as when the answer was sent.
      const project = listProjects().find((p) => p.advisor?.some((m) => m.id === id));
      const message = project?.advisor?.find((m) => m.id === id);
      const option = message?.options?.[Number(extra)];
      let outcome: string;
      if (!project || !message || !option) outcome = 'This advice is too old to act on.';
      else {
        const mode = describe(project, state.allowApprove)?.mode;
        const allowed = state.allowApprove && ((mode === 'approve' && (option.action === 'approve' || option.action === 'decline')) || (option.action === 'retry' && project.status === 'failed'));
        if (!allowed) outcome = 'This one cannot be decided from here. Open the harness on your computer.';
        else {
          try {
            await actOnAdvice(project.id, message.id, Number(extra));
            outcome = `Done: ${option.title}. The team continues.`;
          } catch (err) {
            outcome = `That did not work: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
      }
      await api.answer(u.callback_query.id, outcome);
      if (u.callback_query.message) await api.clearButtons(chat, u.callback_query.message.message_id).catch(() => undefined);
      await api.send(chat, outcome);
      return;
    }
    const notice = state.outbox.find((n) => n.id === id);
    if (!notice) return void (await api.answer(u.callback_query.id, 'This message is too old to act on.'));
    if (verb === 'ad') {
      await api.answer(u.callback_query.id, 'Asking your advisor.');
      const title = loadProject(notice.projectId)?.gate?.title;
      await consult(api, chat, notice.projectId, title ? `I am being asked to decide on "${title}". Help me understand it, tell me my options and what you recommend.` : 'Help me understand where this project stands, what my options are and what you recommend.', notice.messageId);
      return;
    }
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
  if (/^\/(status|start|help)\b/i.test(text)) {
    const needing = listProjects().map((p) => ({ p, d: describe(p, state.allowApprove) })).filter((x) => x.d && x.p.status !== 'done');
    await api.send(chat, `${needing.length ? `Waiting for you:\n${needing.map((x) => `\u2022 ${x.p.name}: ${x.p.gate?.title ?? x.p.status.replace(/_/g, ' ')}`).join('\n')}\n\nTo answer one, reply to my message about it.` : 'Nothing is waiting for you.'}\n\nAny other message you send me is put to your advisor.`);
    return;
  }
  // Anything else is a question for the advisor. A reply to one of my messages is about that message's project.
  const about = u.message.reply_to_message ? state.outbox.find((n) => n.messageId === u.message!.reply_to_message!.message_id)?.projectId : undefined;
  const target = about ? { id: about, choices: [] } : projectFor(state);
  if (target.id) return consult(api, chat, target.id, text, u.message.message_id);
  if (target.choices.length === 0) return void (await api.send(chat, 'There is no project to ask about yet.'));
  updateNotify((s) => { s.pendingQuestion = { text: text.slice(0, 4000), projects: target.choices.map((c) => c.id) }; });
  await api.send(chat, 'Which project is this about?', { buttons: target.choices.map((c, i) => [{ text: clipText(c.name, 40), callback_data: `pj:${i}` }]), replyTo: u.message.message_id });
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
