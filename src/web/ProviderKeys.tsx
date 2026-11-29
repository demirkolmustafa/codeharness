import { useEffect, useState } from 'react';
import { PROVIDER_INFO, type ProviderId, type ProviderStatus } from '../shared/providers.ts';
import { api } from './api.ts';

/** The owner's own API keys. A key can be typed in, tested and removed; it is never shown again. */
export function ProviderKeys({ opencodeInstalled, onChanged }: { opencodeInstalled: boolean; onChanged: () => void }) {
  const [providers, setProviders] = useState<ProviderStatus[]>();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string>();
  const [notes, setNotes] = useState<Record<string, { ok: boolean; message: string }>>({});

  useEffect(() => {
    api.providers().then(setProviders).catch((e) => setNotes({ all: { ok: false, message: String(e.message ?? e) } }));
  }, []);

  const act = async (id: ProviderId, work: () => Promise<{ providers: ProviderStatus[]; note?: { ok: boolean; message: string } }>) => {
    setBusy(id);
    try {
      const out = await work();
      setProviders(out.providers);
      setNotes((n) => ({ ...n, [id]: out.note ?? { ok: true, message: 'Saved.' } }));
      onChanged();
    } catch (e) {
      setNotes((n) => ({ ...n, [id]: { ok: false, message: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="card">
      <h3>Your own API keys</h3>
      <p className="muted">
        Keys for services that sell access to many models. Agents use them through the OpenCode tool: once a key is saved, that service's models appear in the model lists
        for OpenCode above, named like <code>openrouter/…</code>.
      </p>
      {!opencodeInstalled && <div className="banner warn">OpenCode is not installed on this computer, so these keys cannot be used yet. Install it with <code>npm install -g opencode-ai</code>, then press "Check again" at the top of this page.</div>}
      {notes.all && <div className="banner bad">{notes.all.message}</div>}
      {(providers ?? []).map((p) => {
        const info = PROVIDER_INFO[p.id];
        const custom = !info.baseUrl;
        const url = urls[p.id] ?? p.baseUrl ?? '';
        const key = keys[p.id] ?? '';
        const dirty = key.trim() !== '' || (custom && url.trim() !== (p.baseUrl ?? ''));
        return (
          <div key={p.id} className="provider">
            <div className="provider-head">
              <strong>{info.label}</strong>
              <span className={`pill ${p.hasKey ? 'ok' : 'off'}`}>{p.hasKey ? `Key saved, ending in ${p.ending}` : 'No key'}</span>
              {custom && p.models && <span className="pill off">{p.models.length} model(s) found</span>}
            </div>
            <p className="muted small">{info.plain}</p>
            {custom && (
              <label className="field">
                <span>Address of the API (ask {info.label} for its "OpenAI-compatible base URL")</span>
                <input value={url} placeholder="https://…/v1" onChange={(e) => setUrls((u) => ({ ...u, [p.id]: e.target.value }))} />
              </label>
            )}
            <label className="field">
              <span>{p.hasKey ? 'Replace the key' : 'API key'}</span>
              <input type="password" autoComplete="off" value={key} placeholder={p.hasKey ? 'Leave empty to keep the saved key' : 'Paste the key here'} onChange={(e) => setKeys((k) => ({ ...k, [p.id]: e.target.value }))} />
            </label>
            <div className="actions">
              <button
                className="btn primary"
                disabled={!dirty || busy !== undefined}
                onClick={() => act(p.id, async () => {
                  const next = await api.setProvider(p.id, { key: key.trim() || undefined, baseUrl: custom && url.trim() ? url.trim() : undefined });
                  setKeys((k) => ({ ...k, [p.id]: '' }));
                  return { providers: next };
                })}
              >
                Save
              </button>
              <button className="btn" disabled={!p.hasKey || dirty || busy !== undefined} onClick={() => act(p.id, async () => { const r = await api.testProvider(p.id); return { providers: r.providers, note: r }; })}>
                {busy === p.id ? 'Working…' : custom ? 'Test the key and find its models' : 'Test the key'}
              </button>
              <button className="btn" disabled={!p.hasKey || busy !== undefined} onClick={() => act(p.id, async () => ({ providers: await api.removeProvider(p.id), note: { ok: true, message: 'Removed.' } }))}>Remove</button>
            </div>
            {notes[p.id] && <p className={notes[p.id]!.ok ? 'ok-text small' : 'bad-text small'}>{notes[p.id]!.message}</p>}
            {custom && p.hasKey && !p.models && <p className="muted small">Press the test button once: the harness has to ask {info.label} which models it offers before agents can use them.</p>}
          </div>
        );
      })}
      <p className="muted small">
        Keys are saved in a file on this computer that only your user account can read, are never shown again or sent back to this page, and are given only to OpenCode, not to
        other agent tools or to a project's tests. The file is not encrypted. Testing a key sends it to that service once, with no prompt, so it should not cost anything.
      </p>
    </section>
  );
}
