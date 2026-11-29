import { useEffect, useState } from 'react';
import type { Guideline, GuidelineEntry, GuidelineKind } from '../shared/guidelines.ts';
import { api } from './api.ts';

const GROUPS: { kind: GuidelineKind; title: string; about: string }[] = [
  { kind: 'roles', title: 'Who each agent is', about: 'How each member of the team thinks and behaves, whatever it is working on. Start here.' },
  { kind: 'tasks', title: 'What an agent is told for each step', about: 'The exact instructions for one step of the work, such as writing the specification or reviewing a ticket. Many of these say what shape the answer must have; change that part with care.' },
  { kind: 'reference', title: 'Rules shared by several agents', about: 'Passages kept once and given to every agent that needs them, such as what a good test is. Changing one changes it for all of them.' },
  { kind: 'personas', title: 'The people the testers play', about: 'Each tester uses the finished product as one of these people.' },
  { kind: 'style', title: 'How agents write', about: 'How agents word their working notes, and how they must write anything you read.' },
];

/** Read, change and restore the instructions the agents are given. */
export function Guidelines() {
  const [list, setList] = useState<GuidelineEntry[]>([]);
  const [open, setOpen] = useState<Guideline | null>(null);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [compare, setCompare] = useState(false);

  const load = () => api.guidelines().then(setList).catch((e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const show = (g: Guideline, message = '') => { setOpen(g); setDraft(g.text); setNote(message); setError(''); setCompare(false); void load(); };
  const pick = (e: GuidelineEntry) => {
    if (open && draft !== open.text && !window.confirm('You have changes that are not saved. Leave them?')) return;
    api.guideline(e.kind, e.name).then((g) => show(g)).catch((err: Error) => setError(err.message));
  };
  const save = () => open && api.saveGuideline(open.kind, open.name, draft).then((g) => show(g, g.edited ? 'Saved. Agents get this text from their next run.' : 'This is the same as the original, so nothing is stored.')).catch((e: Error) => { setError(e.message); setNote(''); });
  const reset = () => open && window.confirm('Go back to the original text? Your version is deleted.') && api.resetGuideline(open.kind, open.name).then((g) => show(g, 'Back to the original.')).catch((e: Error) => setError(e.message));

  const edited = list.filter((e) => e.edited).length;
  const dirty = open !== null && draft !== open.text;

  return (
    <section className="card">
      <h3>The agents' guidelines</h3>
      <p className="muted small">
        Everything an agent is told is plain text, shown here. You can read it and change it. A change applies to every project, from the agent's next run; work already done is not redone.
        {edited > 0 ? ` You have changed ${edited} of ${list.length}.` : ' Nothing has been changed from the original.'}
      </p>
      <div className="guidelines">
        <nav className="gl-list" aria-label="Guidelines">
          {GROUPS.map((group) => (
            <details key={group.kind} open={group.kind === 'roles' || open?.kind === group.kind}>
              <summary><strong>{group.title}</strong> <span className="muted small">({list.filter((e) => e.kind === group.kind).length})</span></summary>
              <p className="muted small">{group.about}</p>
              <ul>
                {list.filter((e) => e.kind === group.kind).map((e) => (
                  <li key={e.name}>
                    <button type="button" className={`link ${open?.kind === e.kind && open.name === e.name ? 'current' : ''}`} onClick={() => pick(e)}>{e.title}</button>
                    {e.edited && <span className="pill sev-medium">changed</span>}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </nav>
        <div className="gl-editor">
          {!open && <p className="muted">Choose one on the left to read it.</p>}
          {open && (
            <>
              <div className="gl-head">
                <strong>{open.title}</strong>
                {open.edited ? <span className="pill sev-medium">your version</span> : <span className="pill off">original</span>}
              </div>
              {open.markers.length > 0 && (
                <p className="muted small">
                  Keep these markers exactly as they are: {open.markers.map((m) => <code key={m}>{m}</code>)}. Each is a place where the harness puts something in. A marker starting with <code>{'{{include:'}</code> pulls in the shared rule of that name, which you can read and change under "Rules shared by several agents". Any other marker is filled with the facts of the moment, such as the ticket or your answers. You may move a marker; saving is refused if one is missing.
                </p>
              )}
              <textarea className="gl-text" value={draft} spellCheck={false} onChange={(e) => { setDraft(e.target.value); setNote(''); }} aria-label={`Guideline text: ${open.title}`} />
              <div className="gl-actions">
                <button type="button" className="btn primary" disabled={!dirty} onClick={() => void save()}>Save</button>
                <button type="button" className="btn" disabled={!dirty} onClick={() => { setDraft(open.text); setError(''); }}>Undo my typing</button>
                <button type="button" className="btn" disabled={!open.edited} onClick={() => void reset()}>Reset to original</button>
                {open.edited && <button type="button" className="link" onClick={() => setCompare(!compare)}>{compare ? 'Hide the original' : 'Show the original'}</button>}
              </div>
              {note && <p className="ok-text small">{note}</p>}
              {error && <p className="bad-text small">{error}</p>}
              {compare && <pre className="gl-original">{open.original}</pre>}
              <p className="muted small">
                A line beginning with "Never" is usually a safety rule: it stops an agent from weakening a test, asking you for a password, or reaching outside your computer. Think twice before removing one. Text inside a <code>```json</code> block is the exact shape the harness reads back; if you change it, that step will fail.
              </p>
            </>
          )}
          {!open && error && <p className="bad-text small">{error}</p>}
        </div>
      </div>
    </section>
  );
}
