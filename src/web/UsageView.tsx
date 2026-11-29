import { useEffect, useState } from 'react';
import type { AccountState, AgentId, Meta } from '../shared/types.ts';
import { AgentBadge } from './AgentBadge.tsx';
import { api } from './api.ts';

/** "in 19 min", "in 3 d". Returns undefined for a time that has passed. */
function until(iso: string | undefined, now: number): string | undefined {
  if (!iso) return undefined;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return undefined;
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `in ${min} min`;
  if (min < 48 * 60) return `in ${Math.round(min / 60)} h`;
  return `in ${Math.round(min / 1440)} d`;
}

// Where each provider keeps its limit resets, as shown on the provider's own screens.
// The harness cannot use a reset for you: these exist only as buttons in the provider's app.
const RESET_WHERE: Partial<Record<AgentId, string>> = {
  claude: 'In the Claude app: Settings → Usage → Limit resets.',
  codex: 'In Codex: Usage & billing → Usage limit resets.',
};

const windowName = (name: string) => name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const level = (u: number) => (u >= 1 ? 'full' : u >= 0.8 ? 'high' : 'ok');

function AccountCard({ account, index, now, threshold, onChanged }: { account: AccountState; index: number; now: number; threshold: number; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const resting = until(account.limitedUntil, now);
  const windows = Object.entries(account.windows ?? {}).sort((a, b) => b[1].utilization - a[1].utilization);
  const tokens = account.inputTokens + account.outputTokens;
  const days = Object.entries(account.daily ?? {}).sort().slice(-14);
  const peak = Math.max(1, ...days.map(([, d]) => d.seconds));

  async function useReset() {
    const full = windows.some(([, w]) => w.utilization >= 0.5);
    if (!window.confirm(`Use one of this account's ${account.resetCredits} limit reset(s) now?\n\nThis cannot be undone.${full ? '' : '\n\nThis account has used less than half of its allowance, so a reset would gain little.'}`)) return;
    setBusy(true);
    setMessage('');
    try {
      const r = await api.useReset(account.key);
      setMessage(`${r.message}${r.stillLimited ? ' The account is still at a limit.' : ''}`);
      onChanged();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function check(afterReset = false) {
    setBusy(true);
    setMessage('');
    try {
      const r = await api.checkAccount(account.key, afterReset);
      setMessage(!r.ok ? (r.output || 'The tool reported an error with no details.') : `${r.free ? 'Updated. This check used none of your allowance.' : r.reported ? 'Updated.' : account.agent === 'codex' ? 'Codex answered but gave no usage window. That happens when it is signed in with an API key instead of a ChatGPT plan.' : 'The tool answered. It does not report its limits.'}${r.model ? ` Model: ${r.model}.` : ''}`);
      onChanged();
    } catch (err) {
      setMessage((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className={`account ${resting ? 'limited' : ''}`}>
      <div className="account-head">
        <span className="account-n">{index}</span>
        <strong>{account.label}</strong>
        {resting ? <span className="pill bad">Limit reached</span> : windows.some(([, w]) => w.utilization >= threshold && (!w.resetsAt || new Date(w.resetsAt).getTime() > now)) ? <span className="pill sev-medium" title="Another interchangeable account will be used first, if there is one.">Near its limit</span> : account.runs === 0 && windows.length === 0 ? <span className="pill off">No data yet</span> : <span className="pill ok">Available</span>}
      </div>

      {windows.length === 0 && <p className="muted small">This tool has not reported a usage window{account.agent === 'claude' || account.agent === 'codex' ? ' yet. Press "Check now" or run a project.' : '. Only Claude Code and Codex report one at present.'}</p>}
      {Object.entries(account.modelLimits ?? {}).filter(([, t]) => new Date(t).getTime() > now).map(([family, t]) => (
        <p key={family} className="bad-text small">The {family} model has reached its own limit on this account and rests {until(t, now)}. Other models on this account still work.</p>
      ))}
      {(account.plan || account.resetCredits !== undefined) && (
        <p className="muted small">
          {account.plan && <>Plan: {account.plan}. </>}
          {account.resetCredits !== undefined && <>{account.resetCredits === 0 ? 'No limit resets available.' : `${account.resetCredits} limit reset(s) available. One is spent only when you press "Use a reset".`}</>}
        </p>
      )}
      {windows.map(([name, w]) => (
        <div key={name} className="window">
          <div className="window-top"><span>{windowName(name)}</span><span className={`pct ${level(w.utilization)}`}>{Math.round(w.utilization * 100)}%</span></div>
          <div className="wbar"><div className={level(w.utilization)} style={{ width: `${Math.min(100, w.utilization * 100)}%` }} /><span className="mark" style={{ left: `${threshold * 100}%` }} title={`The harness switches account at ${Math.round(threshold * 100)}%`} /></div>
          <div className="muted small">{until(w.resetsAt, now) ? `resets ${until(w.resetsAt, now)}` : w.resetsAt ? 'reset time has passed; check again for current figures' : 'reset time not reported'}</div>
        </div>
      ))}
      {resting && <p className="again">Usable again {resting}</p>}
      {resting && RESET_WHERE[account.agent] && (
        <div className="reset-hint">
          <strong>Have a limit reset?</strong> {RESET_WHERE[account.agent]} Use one there, signed in to this account, then press the button below. The harness checks the account and puts it back to work if the limit is gone.
        </div>
      )}

      <div className="consumption">
        <div><strong>{account.runs}</strong><span>runs</span></div>
        <div><strong>{account.seconds >= 3600 ? `${(account.seconds / 3600).toFixed(1)} h` : `${Math.round(account.seconds / 60)} min`}</strong><span>agent time</span></div>
        <div><strong>{tokens ? (tokens >= 1e6 ? `${(tokens / 1e6).toFixed(1)}M` : `${Math.round(tokens / 1000)}k`) : 'n/a'}</strong><span>tokens</span></div>
        <div><strong>{account.costUsd ? `$${account.costUsd.toFixed(2)}` : 'n/a'}</strong><span>cost est.</span></div>
      </div>
      {days.length > 1 && (
        <div className="spark" title="Agent time per day, last 14 days with activity">
          {days.map(([day, d]) => <div key={day} title={`${day}: ${Math.round(d.seconds / 60)} min, ${d.runs} runs`} style={{ height: `${Math.max(6, (d.seconds / peak) * 100)}%` }} />)}
        </div>
      )}

      <div className="actions">
        <button className="btn small" disabled={busy || !!resting} onClick={() => check()} title={account.agent === 'claude' || account.agent === 'codex' ? "Asks the tool for the current limits. Uses none of this account's allowance." : "Sends one tiny request to read the current limits. Uses a little of this account's allowance."}>{busy ? 'Checking…' : 'Check now'}</button>
        {account.agent === 'codex' && (account.resetCredits ?? 0) > 0 && <button className={`btn small ${resting ? 'primary' : ''}`} disabled={busy} onClick={useReset} title="Spends one of this account's limit resets. This cannot be undone.">Use a reset ({account.resetCredits} left)</button>}
        {resting && <button className="btn small primary" disabled={busy} onClick={() => check(true)} title="Sends one tiny request to confirm the limit is gone. If it is not, the account stays resting.">I used a reset: check again</button>}
        {resting && <button className="btn small" onClick={() => api.clearLimit(account.key).then(onChanged)} title="Skips the check and lets projects try this account straight away.">Use again now</button>}
        <span className="muted small">{message || (account.checkedAt ? `limits read ${new Date(account.checkedAt).toLocaleString()}` : '')}</span>
      </div>
    </div>
  );
}

export function UsageView({ meta, onChanged }: { meta: Meta; onChanged: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const groups = new Map<AgentId, AccountState[]>();
  for (const a of meta.accounts) groups.set(a.agent, [...(groups.get(a.agent) ?? []), a]);
  const label = (id: AgentId) => meta.agents.find((a) => a.id === id)?.label ?? id;
  const usedBy = (a: AccountState) => Object.entries(meta.settings.roles).some(([, r]) => r.agent === a.agent && (r.profile || 'default') === a.profile);

  return (
    <div className="page">
      <h1>Accounts &amp; usage</h1>
      <p className="lead">Every subscription the harness can use, how much of each usage window is consumed, and what each has done.</p>
      {groups.size === 0 && <div className="card"><p className="muted">No agent tool was found on this computer and no accounts are configured. Add them under <a href="#/settings">Agents &amp; settings</a>.</p></div>}
      {[...groups.entries()].map(([agent, accounts]) => (
        <section key={agent} className="provider">
          <div className="provider-head">
            <AgentBadge agent={agent} />
            <h3>{label(agent)}</h3>
            {accounts.some(usedBy) && <span className="pill ok">in use by a role</span>}
            <span className="muted small">{accounts.length} account{accounts.length === 1 ? '' : 's'} · {accounts.filter((a) => until(a.limitedUntil, now)).length} resting</span>
          </div>
          <div className="account-grid">
            {accounts.map((a, i) => <AccountCard key={a.key} account={a} index={i + 1} now={now} threshold={meta.settings.switchThreshold} onChanged={onChanged} />)}
          </div>
        </section>
      ))}
      <p className="muted small">
        Figures cover only what ran through this harness, plus the limits each tool reported the last time it ran or was checked; use of the same
        subscription elsewhere shows up in the window percentage only after the next run or check. Window percentages, tokens and cost are read from
        Claude Code only. Cost is the tool's own estimate, not an amount charged on a subscription. The order accounts are used in is set per role
        under <a href="#/settings">Agents &amp; settings</a>.
      </p>
    </div>
  );
}
