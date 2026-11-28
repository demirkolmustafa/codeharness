import { useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import { AGENTS, ROLES, type AgentId, type Meta, type Settings } from '../shared/types.ts';
import { api } from './api.ts';

const CLI_IDS = ['claude', 'codex', 'gemini', 'opencode'] as const;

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

  const sameModel = settings.roles.implementer.agent === settings.roles.reviewer.agent && settings.roles.implementer.model === settings.roles.reviewer.model;

  return (
    <div className="page">
      <h1>Agents &amp; settings</h1>

      <section className="card">
        <h3>Coding agents on this computer</h3>
        <p className="muted">
          The harness does not hold any API keys. Each agent is a separate program that you install and sign in to yourself;
          the harness starts it and gives it instructions.
        </p>
        <table className="table">
          <thead>
            <tr><th>Agent</th><th>Status</th><th>Command</th><th>Extra arguments</th></tr>
          </thead>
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
        <h3>Who does what</h3>
        <p className="muted">
          Pick an agent for each role. Leave the model empty to use that agent's own default. For OpenCode, write the model
          as <code>provider/model</code>; run <code>opencode models</code> in a terminal to see the names available to you.
        </p>
        <table className="table">
          <thead>
            <tr><th>Role</th><th>Agent</th><th>Model (optional)</th></tr>
          </thead>
          <tbody>
            {ROLES.map((role) => (
              <tr key={role}>
                <td><strong>{ROLE_INFO[role].title}</strong><div className="muted small">{ROLE_INFO[role].plain}</div></td>
                <td>
                  <select value={settings.roles[role].agent} onChange={(e) => edit((d) => { d.roles[role].agent = e.target.value as AgentId; })}>
                    {AGENTS.map((a) => {
                      const s = meta.agents.find((x) => x.id === a);
                      return <option key={a} value={a}>{s?.label ?? a}{s?.available ? '' : ' (not found)'}</option>;
                    })}
                  </select>
                </td>
                <td><input value={settings.roles[role].model} placeholder="agent default" onChange={(e) => edit((d) => { d.roles[role].model = e.target.value.trim(); })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {sameModel && <div className="banner warn">The developer and the code reviewer use the same agent and model. A reviewer on a different model tends to catch more, because it does not share the developer's blind spots.</div>}
      </section>

      <section className="card">
        <h3>Limits</h3>
        <div className="row">
          <label className="field">
            <span>Fix attempts per ticket before asking you</span>
            <input type="number" min={1} max={10} value={settings.maxFixAttempts} onChange={(e) => edit((d) => { d.maxFixAttempts = Number(e.target.value); })} />
          </label>
          <label className="field">
            <span>Minutes before a single agent run is stopped</span>
            <input type="number" min={1} max={240} value={settings.runTimeoutMinutes} onChange={(e) => edit((d) => { d.runTimeoutMinutes = Number(e.target.value); })} />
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
