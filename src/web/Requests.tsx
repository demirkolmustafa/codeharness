import { useState } from 'react';
import type { ChangeRequest, Project } from '../shared/types.ts';
import { api } from './api.ts';

const KIND: Record<ChangeRequest['kind'], { label: string; hint: string; placeholder: string }> = {
  fault: { label: 'Something is wrong', hint: 'The product does something it should not, or fails to do something it should. The team first writes a test that shows the fault, then repairs it.', placeholder: 'What did you do, what did you expect, and what happened instead? For example: I saved a key and the screen still said no key was set.' },
  new: { label: 'I want something new', hint: 'Something the product does not do today. It is written as new examples for you to approve before anything is built.', placeholder: 'What should a person be able to do that they cannot do today? For example: let me export the list as a file.' },
};

const WORDS: Record<ChangeRequest['kind'], string> = { fault: 'a fault to put right', new: 'something new' };

const PHASE: Record<string, string> = { triage: 'the analyst is sizing it up', questions: 'waiting for your answers', specify: 'being written into the specification', design: 'the architect is fitting it into the design', plan: 'being cut into tickets' };

function where(project: Project, r: ChangeRequest): string {
  if (project.status === 'awaiting_approval' && project.gate?.change === r.id) return 'waiting for you to approve what changes';
  if (r.phase && project.stage === 'plan') return PHASE[r.phase] ?? 'being prepared';
  const mine = project.tickets.filter((t) => t.request === r.id);
  const done = mine.filter((t) => t.status === 'done').length;
  if (project.stage === 'build') return `being built: ${done} of ${mine.length} ticket(s) done`;
  return { improve: 'being checked over', verify: 'being tried by the testers', security: 'in the security check', document: 'being written up in the guides', done: 'being wrapped up' }[project.stage as string] ?? 'in progress';
}

/** What the owner asks of a product that already exists: a list they add to, which the team works through one at a time. */
export function RequestsCard({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const [kind, setKind] = useState<ChangeRequest['kind']>('new');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!project.spec) return null;
  const list = project.requests ?? [];
  const waiting = list.filter((r) => r.status === 'waiting');
  const active = list.find((r) => r.status === 'active');
  const done = list.filter((r) => r.status === 'done');
  const firstBuilt = project.status === 'done' || list.some((r) => r.status !== 'waiting');
  const run = (work: () => Promise<unknown>) => { setBusy(true); setError(''); work().then(() => onChanged()).catch((e: Error) => setError(e.message)).finally(() => setBusy(false)); };
  const add = () => run(() => api.addRequest(project.id, kind, text).then(() => setText('')));

  return (
    <section className="card requests">
      <h3>{firstBuilt ? `Ask for a change${project.version && project.version > 1 ? ` (the product is at version ${project.version})` : ''}` : 'Ask for a change after the first version'}</h3>
      <p className="muted small">
        {firstBuilt
          ? 'Tell the team what is wrong or what you want next. Requests are built one at a time, in the order of this list. Each one is tested, checked for security and written up, and becomes a new version.'
          : 'The first version is still being built. You can already note what you want next; the team starts on this list once the first version is finished.'}
      </p>

      {active && (
        <div className="request active">
          <span className="pill sev-medium">working on it</span> <strong>{active.id}: {WORDS[active.kind]}</strong>{active.size && <span className="muted small"> · judged {active.size}</span>}
          <p>{active.summary || active.text}</p>
          <p className="muted small">Now: {where(project, active)}.</p>
        </div>
      )}

      {waiting.length > 0 && (
        <ol className="request-list">
          {waiting.map((r, i) => (
            <li key={r.id} className="request">
              <span><span className="pill off">{i === 0 && !active ? 'next' : `waiting, place ${i + 1}`}</span> <strong>{KIND[r.kind].label}:</strong> {r.text}</span>
              <span className="request-actions">
                {i > 0 && <button type="button" className="link" disabled={busy} onClick={() => run(() => api.editRequest(project.id, r.id, 'up'))}>Move up</button>}
                {i < waiting.length - 1 && <button type="button" className="link" disabled={busy} onClick={() => run(() => api.editRequest(project.id, r.id, 'down'))}>Move down</button>}
                <button type="button" className="link" disabled={busy} onClick={() => run(() => api.editRequest(project.id, r.id, 'remove'))}>Remove</button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="request-kinds" role="radiogroup" aria-label="What kind of request">
        {(['new', 'fault'] as const).map((k) => (
          <label key={k} className={`choice ${kind === k ? 'selected' : ''}`}>
            <input type="radio" name="request-kind" checked={kind === k} onChange={() => setKind(k)} />
            <span><strong>{KIND[k].label}</strong><small>{KIND[k].hint}</small></span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>In your own words</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={KIND[kind].placeholder} />
      </label>
      <button type="button" className="btn primary" disabled={busy || text.trim().length < 10} onClick={add}>{active || waiting.length > 0 || !firstBuilt ? 'Add to the list' : 'Start on this'}</button>
      {error && <p className="bad-text small">{error}</p>}

      {done.length > 0 && (
        <details className="evidence" open={done.length <= 3}>
          <summary>Versions so far ({done.length + 1})</summary>
          <ol className="versions">
            {[...done].reverse().map((r) => (
              <li key={r.id}>
                <span className="version-n">Version {r.version}</span>
                <span><strong>{r.summary || r.text}</strong> <span className="muted small">{WORDS[r.kind]}, {r.size ?? 'unsized'}{r.finishedAt ? `, finished ${new Date(r.finishedAt).toLocaleDateString()}` : ''}</span>
                  <span className="muted small request-what">You asked: "{r.text}" {r.examples && (r.examples.added.length + r.examples.changed.length + r.examples.removed.length > 0) ? `It added ${r.examples.added.length} example(s), changed ${r.examples.changed.length} and removed ${r.examples.removed.length}.` : 'No example had to change.'} Built as {r.tickets?.join(', ') || 'no tickets'}.</span>
                </span>
              </li>
            ))}
            <li><span className="version-n">Version 1</span><span><strong>The first version</strong> <span className="muted small">built from your original idea</span></span></li>
          </ol>
        </details>
      )}
    </section>
  );
}
