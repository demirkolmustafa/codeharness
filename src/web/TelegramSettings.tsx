import { useEffect, useState } from 'react';
import type { NotifyStatus } from '../shared/notify.ts';
import { api } from './api.ts';

/** Connect a Telegram bot so the harness can reach the owner away from the computer. */
export function TelegramSettings() {
  const [status, setStatus] = useState<NotifyStatus>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();

  const load = () => api.notify().then(setStatus).catch(() => undefined);
  useEffect(() => {
    void load();
    const t = setInterval(load, 4000); // pairing happens on the phone; this page should notice
    return () => clearInterval(t);
  }, []);

  const act = async (work: () => Promise<NotifyStatus>, done?: string) => {
    setBusy(true);
    setNote(undefined);
    try {
      setStatus(await work());
      if (done) setNote({ ok: true, text: done });
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h3>Messages on Telegram</h3>
      <p className="muted">The harness messages you when a project needs you, so you do not have to watch this page. Ordinary steps can be approved from the message.</p>
      {!status?.connected && (
        <>
          <ol className="steps-list">
            <li>In Telegram, open a chat with <strong>@BotFather</strong> and send <code>/newbot</code>. Follow its questions.</li>
            <li>BotFather gives you a token: a long line of numbers and letters. Paste it here.</li>
          </ol>
          <label className="field">
            <span>Bot token</span>
            <input type="password" autoComplete="off" value={token} placeholder="123456789:AA…" onChange={(e) => setToken(e.target.value)} />
          </label>
          <div className="actions"><button className="btn primary" disabled={busy || !token.trim()} onClick={() => act(async () => { const s = await api.connectTelegram(token); setToken(''); return s; })}>{busy ? 'Checking…' : 'Connect'}</button></div>
        </>
      )}
      {status?.connected && !status.paired && (
        <div className="banner warn">
          <strong>One step left.</strong> In Telegram, open a chat with your bot{status.botName ? <> (<code>@{status.botName}</code>)</> : ''} and send it this code: <strong className="pair-code">{status.pairingCode}</strong>
          <br />The first chat that sends the code becomes the only one the harness listens to.
        </div>
      )}
      {status?.connected && status.paired && (
        <>
          <p><span className="pill ok">Connected</span> {status.botName && <>through <code>@{status.botName}</code></>}</p>
          <label className={`choice ${status.allowApprove ? 'selected' : ''}`}>
            <input type="checkbox" checked={status.allowApprove} disabled={busy} onChange={(e) => act(() => api.notifyOptions(e.target.checked))} />
            <span>
              <strong>Let me approve ordinary steps from Telegram</strong>
              <small>
                With this on, a message about an ordinary step has Approve and Request changes buttons, and a developer's request for information can be answered by replying.
                Sensitive tickets, specification changes, new dependencies and serious security findings are only announced: those are decided on this computer.
              </small>
            </span>
          </label>
        </>
      )}
      {status?.connected && (
        <div className="actions">
          {status.paired && <button className="btn" disabled={busy} onClick={() => act(() => api.notifyTest(), 'Sent. Look at Telegram.')}>Send a test message</button>}
          <button className="btn" disabled={busy} onClick={() => act(() => api.disconnectTelegram(), 'Disconnected.')}>Disconnect</button>
        </div>
      )}
      {note && <p className={note.ok ? 'ok-text small' : 'bad-text small'}>{note.text}</p>}
      {status && status.recent.length > 0 && (
        <details className="evidence">
          <summary>Recent messages</summary>
          <ul className="findings">
            {status.recent.map((r, i) => (
              <li key={i}><span className={`pill ${r.state === 'sent' ? 'ok' : r.state === 'waiting' ? 'sev-medium' : 'off'}`}>{r.state === 'sent' ? 'sent' : r.state === 'waiting' ? 'waiting to be sent' : 'not needed any more'}</span> {r.text} {r.state === 'waiting' && r.error && <span className="muted small">— {r.error}</span>}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="muted small">
        Messages contain the project's name and the text of the approval, and pass through Telegram's servers. They work only while this computer is awake and the harness is
        running; a message that could not be sent is kept and sent later. The bot token is saved in a file only your user account can read.
      </p>
    </section>
  );
}
