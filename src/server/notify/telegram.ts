// The small part of Telegram's Bot API the harness uses. Every call is an
// HTTPS POST of JSON to https://api.telegram.org/bot<token>/<method>.
// The harness asks Telegram for new messages ("long polling"); Telegram never
// connects to this computer, so nothing here is reachable from the internet.

export interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: { id: number }; text?: string; reply_to_message?: { message_id: number } };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } };
}

export type Button = { text: string; callback_data: string };

export class Telegram {
  constructor(
    private token: string,
    private fetcher: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    let res: Response;
    try {
      res = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      // The address contains the token: never let it into an error message or a log.
      throw new Error(`Telegram could not be reached (${err instanceof Error ? err.name : 'error'}).`);
    }
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!data.ok) throw new Error(res.status === 401 || res.status === 404 ? 'Telegram does not accept this bot token.' : `Telegram answered: ${data.description ?? res.status}`);
    return data.result as T;
  }

  getMe = () => this.call<{ username?: string; first_name?: string }>('getMe', {});
  /** `buttons` is one row, or several rows when given as a list of lists. */
  send = (chatId: number, text: string, opts: { buttons?: Button[] | Button[][]; replyTo?: number; forceReply?: boolean } = {}) =>
    this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      ...(opts.replyTo ? { reply_to_message_id: opts.replyTo } : {}),
      ...(opts.buttons?.length ? { reply_markup: { inline_keyboard: Array.isArray(opts.buttons[0]) ? opts.buttons : [opts.buttons] } } : opts.forceReply ? { reply_markup: { force_reply: true } } : {}),
    });
  updates = (offset: number | undefined, waitSeconds: number) => this.call<TgUpdate[]>('getUpdates', { offset, timeout: waitSeconds, allowed_updates: ['message', 'callback_query'] }, (waitSeconds + 10) * 1000);
  answer = (callbackId: string, text: string) => this.call<boolean>('answerCallbackQuery', { callback_query_id: callbackId, text: text.slice(0, 190) });
  clearButtons = (chatId: number, messageId: number) => this.call<unknown>('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
}
