import { useState } from 'react';
import { AUTONOMY_INFO, HARD_STOPS } from '../shared/pipeline.ts';
import { AUTONOMY_LEVELS, type Autonomy, type Meta } from '../shared/types.ts';
import { api } from './api.ts';

export function NewProject({ meta }: { meta?: Meta }) {
  const [name, setName] = useState('');
  const [idea, setIdea] = useState('');
  const [autonomy, setAutonomy] = useState<Autonomy>('every_stage');
  const [demo, setDemo] = useState(false);
  const [skipMarket, setSkipMarket] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const missing = meta
    ? [...new Set(Object.values(meta.settings.roles).map((r) => r.agent))].filter((id) => !meta.agents.find((a) => a.id === id)?.available)
    : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const p = await api.create({ name, idea, autonomy, demo, skipMarket });
      window.location.hash = `#/p/${p.id}`;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="page narrow" onSubmit={submit}>
      <h1>New project</h1>
      <label className="field">
        <span>Project name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="For example: Invoice tracker" />
      </label>
      <label className="field">
        <span>Your idea</span>
        <textarea value={idea} onChange={(e) => setIdea(e.target.value)} rows={6} required placeholder="Describe what you want in your own words. A few sentences is enough: the analyst will ask you about the rest." />
      </label>
      <fieldset className="field">
        <legend>How much should the team ask you?</legend>
        {AUTONOMY_LEVELS.map((level) => (
          <label key={level} className={`choice ${autonomy === level ? 'selected' : ''}`}>
            <input type="radio" name="autonomy" checked={autonomy === level} onChange={() => setAutonomy(level)} />
            <span>
              <strong>{AUTONOMY_INFO[level].title}</strong>
              <small>{AUTONOMY_INFO[level].plain}</small>
            </span>
          </label>
        ))}
        <p className="muted small">You can change this at any time while the project runs.</p>
        <details className="muted small">
          <summary>Some things always come to you, whatever you choose</summary>
          <ul>{HARD_STOPS.map((h) => <li key={h}>{h}</li>)}</ul>
        </details>
      </fieldset>
      <label className={`choice ${skipMarket ? 'selected' : ''}`}>
        <input type="checkbox" checked={skipMarket} onChange={(e) => setSkipMarket(e.target.checked)} />
        <span>
          <strong>This has no competitors to look at</strong>
          <small>For an internal tool or a personal script. Normally the team first asks which similar products you know, researches them, and has you choose features from what it finds. Tick this to skip that and go straight to the questions about what you want.</small>
        </span>
      </label>
      <label className={`choice ${demo ? 'selected' : ''}`}>
        <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
        <span>
          <strong>Demo mode</strong>
          <small>Use simulated agents instead of real AI. Free and fast; it always builds the same tiny example, whatever you type.</small>
        </span>
      </label>
      {!demo && missing.length > 0 && (
        <div className="banner warn">
          These assigned agents were not found on this computer: {missing.join(', ')}. Fix that under <a href="#/settings">Agents &amp; settings</a>, or use demo mode.
        </div>
      )}
      {error && <div className="banner error">{error}</div>}
      <div className="actions">
        <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Start project'}</button>
      </div>
    </form>
  );
}
