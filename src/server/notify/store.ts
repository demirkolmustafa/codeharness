import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../core/store.ts';

// Everything the notifier must not lose across a restart: the Telegram
// connection, which state of each project the owner has already been told
// about, and the messages still to be delivered. A message is written here
// first and sent afterwards, so a crash or a network failure in between means
// it is sent late, never lost and never sent twice.
//
// The file holds the bot's token, so only the owner's user account may read it.

export type NoticeMode = 'approve' | 'answer' | 'view';

export interface Notice {
  id: string;
  projectId: string;
  /** The exact state of the project this notice is about. A notice for a state that has passed is never acted on. */
  key: string;
  text: string;
  mode: NoticeMode;
  createdAt: string;
  attempts: number;
  /** Do not try again before this time (milliseconds). */
  nextAt: number;
  sentAt?: string;
  messageId?: number;
  error?: string;
  /** Why it was never sent, when it was dropped. */
  dropped?: string;
}

export interface NotifyState {
  telegram?: { token: string; botName?: string; chatId?: number; pairingCode?: string; offset?: number };
  /** May ordinary approvals be given from the phone? Hard stops never can. */
  allowApprove: boolean;
  notified: Record<string, string>;
  outbox: Notice[];
  /** Messages of ours that wait for a typed reply: message id -> what the reply means. */
  awaiting: Record<string, { noticeId: string; kind: 'changes' | 'answer' }>;
  /** A question for the advisor that waits for the owner to say which project it is about. */
  pendingQuestion?: { text: string; projects: string[] };
}

const file = () => path.join(HOME, 'notify.json');

export function readNotify(): NotifyState {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<NotifyState>;
    return { allowApprove: s.allowApprove ?? true, notified: s.notified ?? {}, outbox: s.outbox ?? [], awaiting: s.awaiting ?? {}, telegram: s.telegram, pendingQuestion: s.pendingQuestion };
  } catch {
    return { allowApprove: true, notified: {}, outbox: [], awaiting: {} };
  }
}

export function writeNotify(state: NotifyState): void {
  fs.mkdirSync(HOME, { recursive: true });
  // Keep what is still to be sent, and a short history of what was.
  const pending = state.outbox.filter((n) => !n.sentAt && !n.dropped);
  const finished = state.outbox.filter((n) => n.sentAt || n.dropped).slice(-40);
  state.outbox = [...finished, ...pending];
  const live = new Set(state.outbox.map((n) => n.id));
  state.awaiting = Object.fromEntries(Object.entries(state.awaiting).filter(([, a]) => live.has(a.noticeId)));
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
  fs.chmodSync(file(), 0o600);
}

/** Read, change, write. The notifier is the only writer, and it never awaits between the read and the write. */
export function updateNotify<T>(change: (state: NotifyState) => T): T {
  const state = readNotify();
  const out = change(state);
  writeNotify(state);
  return out;
}
