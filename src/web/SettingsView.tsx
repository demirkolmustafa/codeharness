import { useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import { AGENTS, ROLES, type AccountState, type AgentId, type Meta, type RoleAssignment, type Settings } from '../shared/types.ts';
import { api } from './api.ts';

const CLI_IDS = ['claude', 'codex', 'gemini', 'opencode'] as const;

const envToText = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n');
const textToEnv = (text: string) =>
  Object.fromEntries(text.split('\n').map((l) => l.trim()).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));

export function SettingsView({ meta, onSaved }: { meta: Meta; onSaved: () => void }) {
  const [settings, setSettings] = useState<Settings>(meta.settings);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');

  const edit = (fn: (draft: Settings) => void) => {
    const draft = structuredClone(settings);
    fn(draft);
    setSettings(draft);
    setState('idle');
  };

  async function save() {
    setState('saving');
    setError('');
    try {
      await api.saveSettings(settings);
      setState('saved');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  }

  const label = (id: AgentId) => meta.agents.find((a) => a.id === id)?.label ?? id;
  const same = (a: RoleAssignment, b: RoleAssignment) => a.agent === b.agent && a.model === b.model;

  // A plain function, not a component, so typing in a field does not remount it.
  const assignmentEditor = (value: RoleAssignment, onChange: (fn: (a: RoleAssignment) => void) => void) => {
    const profiles = settings.profiles.filter((p) => p.agent === value.agent);
    return (
      <div className="assign">
        <select value={value.agent} onChange={(e) => onChange((a) => { a.agent = e.target.value as AgentId; a.profile = ''; })}>
          {AGENTS.map((a) => <option key={a} value={a}>{label(a)}{meta.agents.find((x) => x.id === a)?.available ? '' : ' (not found)'}</option>)}
        </select>
        <select value={value.profile ?? ''} onChange={(e) => onChange((a) => { a.profile = e.target.value; })} title="Which account to use">
          <option value="">Default sign-in</option>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <input value={value.model} placeholder="model (agent default)" onChange={(e) => onChange((a) => { a.model = e.target.value.trim(); })} />
      </div>
    );
  };

  return (
    <div className="page">
      <h1>Agents &amp; settings</h1>

      <Usage accounts={meta.accounts} profiles={settings.profiles} label={label} onChanged={onSaved} />

      <section className="card">
        <h3>Coding agents on this computer</h3>
        <p className="muted">
          The harness does not hold any API keys. Each agent is a separate program that you install and sign in to yourself;
          the harness starts it and gives it instructions.
        </p>
        <table className="table">
          <thead><tr><th>Agent</th><th>Status</th><th>Command</th><th>Extra arguments</th></tr></thead>
          <tbody>
            {CLI_IDS.map((id) => {
              const status = meta.agents.find((a) => a.id === id);
              return (
                <tr key={id}>
                  <td><strong>{status?.label ?? id}</strong><div className="muted small">{status?.hint}</div></td>
                  <td>{status?.available ? <span className="pill ok">Found {status.version}</span> : <span className="pill off">Not found</span>}</td>
                  <td><input value={settings.agents[id].command} onChange={(e) => edit((d) => { d.agents[id].command = e.target.value; })} /></td>
                  <td><input value={settings.agents[id].extraArgs.join(' ')} placeholder="optional" onChange={(e) => edit((d) => { d.agents[id].extraArgs = e.target.value.split(/\s+/).filter(Boolean); })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h3>Accounts</h3>
        <p className="muted">
          An account is a separate sign-in for one agent tool. Each one is told to keep its login in its own folder through an
          environment variable, one <code>NAME=value</code> per line. Claude Code reads <code>CLAUDE_CONFIG_DIR</code> and Codex
          reads <code>CODEX_HOME</code>; for other tools check their documentation. After adding an account, sign in once in a
          terminal with the same variable set.
        </p>
        <div className="banner warn">
          Check each provider's terms before using several accounts of the same service to get past usage limits. Some providers
          may not allow it; that has not been verified here. Falling back from one provider to a different one carries no such question.
        </div>
        {settings.profiles.map((p, i) => (
          <div key={i} className="profile">
            <input value={p.label} placeholder="Name, e.g. Claude personal" onChange={(e) => edit((d) => { d.profiles[i]!.label = e.target.value; })} />
            <select value={p.agent} onChange={(e) => edit((d) => { d.profiles[i]!.agent = e.target.value as AgentId; })}>
              {CLI_IDS.map((a) => <option key={a} value={a}>{label(a)}</option>)}
            </select>
            <textarea rows={2} value={envToText(p.env)} placeholder="CLAUDE_CONFIG_DIR=/Users/you/.claude-second" onChange={(e) => edit((d) => { d.profiles[i]!.env = textToEnv(e.target.value); })} />
            <button className="btn small" onClick={() => edit((d) => { const id = d.profiles[i]!.id; d.profiles.splice(i, 1); for (const r of ROLES) { if (d.roles[r].profile === id) d.roles[r].profile = ''; d.fallbacks[r] = d.fallbacks[r].filter((f) => f.profile !== id); } })}>Remove</button>
          </div>
        ))}
        <button className="btn" onClick={() => edit((d) => { d.profiles.push({ id: `p-${Date.now().toString(36)}`, label: '', agent: 'claude', env: {} }); })}>Add account</button>
      </section>

      <section className="card">
        <h3>Who does what</h3>
        <p className="muted">
          Pick an agent, account and model for each role. Leave the model empty to use the agent's own default; for OpenCode write it
          as <code>provider/model</code>. A <strong>fallback</strong> takes over when the account above it reaches its usage limit.
        </p>
        {ROLES.map((role) => (
          <div key={role} className="role">
            <div><strong>{ROLE_INFO[role].title}</strong><div className="muted small">{ROLE_INFO[role].plain}</div></div>
            <div>
              {assignmentEditor(settings.roles[role], (fn) => edit((d) => fn(d.roles[role])))}
              {settings.fallbacks[role].map((f, i) => (
                <div key={i} className="fallback">
                  <span className="muted small">then</span>
                  {assignmentEditor(f, (fn) => edit((d) => fn(d.fallbacks[role][i]!)))}
                  <button className="btn small" onClick={() => edit((d) => { d.fallbacks[role].splice(i, 1); })}>Remove</button>
                </div>
              ))}
              {settings.fallbacks[role].length < 5 && <button className="btn small" onClick={() => edit((d) => { d.fallbacks[role].push({ agent: d.roles[role].agent, model: '', profile: '' }); })}>Add fallback</button>}
            </div>
          </div>
        ))}
        {same(settings.roles.implementer, settings.roles.reviewer) && <div className="banner warn">The developer and the code reviewer use the same agent and model. A reviewer on a different model tends to catch more, because it does not share the developer's blind spots.</div>}
      </section>

      <section className="card">
        <h3>Limits</h3>
        <div className="row four">
          <label className="field">
            <span>Fix attempts per ticket before asking you</span>
            <input type="number" min={1} max={10} value={settings.maxFixAttempts} onChange={(e) => edit((d) => { d.maxFixAttempts = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Minutes before a single agent run is stopped</span>
            <input type="number" min={1} max={240} value={settings.runTimeoutMinutes} onChange={(e) => edit((d) => { d.runTimeoutMinutes = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Most interview rounds per stage</span>
            <input type="number" min={1} max={20} value={settings.maxQuestionRounds} onChange={(e) => edit((d) => { d.maxQuestionRounds = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Minutes to rest an account after a limit, if the tool gives no reset time</span>
            <input type="number" min={1} max={10080} value={settings.limitCooldownMinutes} onChange={(e) => edit((d) => { d.limitCooldownMinutes = Number(e.target.value); })} />
          </label>
        </div>
        <p className="muted small">Project folders: <code>{meta.workspacesDir}</code> · Harness data: <code>{meta.home}</code></p>
      </section>

      {error && <div className="banner error">{error}</div>}
      <div className="actions">
        <button className="btn primary" onClick={save} disabled={state === 'saving'}>{state === 'saving' ? 'Saving…' : 'Save settings'}</button>
        {state === 'saved' && <span className="muted">Saved.</span>}
      </div>
    </div>
  );
}

function Usage({ accounts, profiles, label, onChanged }: { accounts: AccountState[]; profiles: Settings['profiles']; label: (id: AgentId) => string; onChanged: () => void }) {
  const now = Date.now();
  return (
    <section className="card">
      <h3>Usage</h3>
      {accounts.length === 0 ? (
        <p className="muted">Usage per account appears here after the first agent run.</p>
      ) : (
        <table className="table">
          <thead><tr><th>Account</th><th>Runs</th><th>Agent time</th><th>Tokens</th><th>Cost (reported)</th><th>Usage window</th><th>Status</th></tr></thead>
          <tbody>
            {accounts.map((a) => {
              const resting = a.limitedUntil !== undefined && new Date(a.limitedUntil).getTime() > now;
              const tokens = a.inputTokens + a.outputTokens;
              return (
                <tr key={a.key}>
                  <td><strong>{label(a.agent)}</strong><div className="muted small">{profiles.find((p) => p.id === a.profile)?.label ?? (a.profile === 'default' ? 'Default sign-in' : a.profile)}</div></td>
                  <td>{a.runs}</td>
                  <td>{a.seconds >= 3600 ? `${(a.seconds / 3600).toFixed(1)} h` : `${Math.round(a.seconds / 60)} min`}</td>
                  <td>{tokens > 0 ? tokens.toLocaleString() : <span className="muted">not reported</span>}</td>
                  <td>{a.costUsd > 0 ? `$${a.costUsd.toFixed(2)}` : <span className="muted">not reported</span>}</td>
                  <td>
                    {a.utilization !== undefined ? (
                      <>
                        <div className="meter"><div style={{ width: `${Math.min(100, Math.round(a.utilization * 100))}%` }} /></div>
                        <span className="small">{Math.round(a.utilization * 100)}% of {a.window?.replace(/_/g, ' ') ?? 'window'}{a.resetsAt ? `, resets ${new Date(a.resetsAt).toLocaleString()}` : ''}</span>
                      </>
                    ) : <span className="muted">not reported</span>}
                  </td>
                  <td>
                    {resting ? (
                      <>
                        <span className="pill bad">Resting until {new Date(a.limitedUntil!).toLocaleString()}</span>
                        <button className="btn small" onClick={() => api.clearLimit(a.key).then(onChanged)}>Use again now</button>
                      </>
                    ) : <span className="pill ok">Available</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">
        Counts only what ran through this harness. Token, cost and usage-window figures come from the agent tool and are currently read
        from Claude Code only. On a subscription the cost is the tool's own estimate, not an amount you were charged.
      </p>
    </section>
  );
}
