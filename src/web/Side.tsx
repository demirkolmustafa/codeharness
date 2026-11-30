import { useState } from 'react';
import type { Project, SideItem } from '../shared/types.ts';
import { api } from './api.ts';

const KIND: Record<SideItem['kind'], string> = { name: 'Name', look: 'Look', words: 'Words', prepare: 'For you to prepare' };

/** A drawing an agent suggested, shown as a picture. As a picture it cannot run anything, whatever it contains. */
const Drawing = ({ svg, label }: { svg: string; label: string }) => <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt={label} />;
const Swatches = ({ colours }: { colours: string[] }) => <span className="swatches" aria-label={`Colours ${colours.join(', ')}`}>{colours.map((c) => <i key={c} style={{ background: c }} title={c} />)}</span>;

function Item({ project, item, onChanged }: { project: Project; item: SideItem; onChanged: () => void }) {
  const [text, setText] = useState(item.answer ?? '');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(item.status === 'open');
  const run = (work: () => Promise<unknown>) => { setError(''); work().then(() => { setEditing(false); onChanged(); }).catch((e: Error) => setError(e.message)); };
  const how = item.status !== 'answered' ? '' : item.kind === 'prepare' ? 'The team has been told.'
    : item.appliedBy?.startsWith('C') ? `This version was already past that point, so it is on your list for the next version (request ${item.appliedBy}).`
    : item.appliedBy ? `It is being put into the product now (ticket ${item.appliedBy}).`
    : 'Developers who start from now on use it, and it is put into everything already built before testing begins.';

  return (
    <div className={`side-item ${item.status}`}>
      <div className="side-head">
        <strong>{item.title}</strong><span className="pill off">{KIND[item.kind]}</span>
        {item.status === 'answered' && <span className="pill ok">decided</span>}
        {item.status === 'skipped' && <span className="pill off">set aside</span>}
      </div>
      <span>{item.ask}</span>
      {item.why && <span className="muted small">Why it matters: {item.why}</span>}
      {item.placeholder && item.status !== 'answered' && <span className="muted small">Until you decide, the team uses: {item.placeholder}</span>}
      {item.where && <div className="side-where">{item.where}</div>}

      {item.status === 'answered' && !editing && (
        <div className="side-answer">
          {item.svg && <Drawing svg={item.svg} label={item.answer ?? 'Your logo'} />}
          {item.swatches && <Swatches colours={item.swatches} />}
          <span><strong>You decided:</strong> {item.answer}</span>
          <button type="button" className="link" onClick={() => setEditing(true)}>Change</button>
        </div>
      )}
      {how && !editing && <span className="muted small">{how}</span>}

      {editing && (
        <>
          {item.suggestions && item.suggestions.length > 0 && (
            <div className="side-suggestions">
              {item.suggestions.map((s, i) => (
                <button key={i} type="button" className={`side-suggestion ${item.answer === s.value ? 'on' : ''}`} onClick={() => run(() => api.answerSide(project.id, item.id, { pick: i }))} title="Choose this one">
                  {s.svg && <Drawing svg={s.svg} label={s.value} />}
                  {s.swatches && <Swatches colours={s.swatches} />}
                  <strong>{s.value}</strong>
                  {s.note && <span className="muted small">{s.note}</span>}
                </button>
              ))}
            </div>
          )}
          <div className="side-answer">
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={item.kind === 'prepare' ? 'Type "done" when it is ready. Never type a key or password here.' : 'Your own answer'} aria-label={`Your answer: ${item.title}`} />
            <button type="button" className="btn primary" disabled={text.trim().length === 0} onClick={() => run(() => api.answerSide(project.id, item.id, { answer: text }))}>{item.kind === 'prepare' ? 'Mark as ready' : 'Use this'}</button>
            {item.suggestible && <button type="button" className="btn" disabled={item.suggesting} onClick={() => run(() => api.suggestSide(project.id, item.id).then(() => setEditing(true)))}>{item.suggesting ? 'Preparing suggestions…' : item.suggestions?.length ? 'Suggest others' : 'Suggest some'}</button>}
            {item.status === 'open' && <button type="button" className="link" onClick={() => run(() => api.answerSide(project.id, item.id, { skip: true }))}>Not now</button>}
          </div>
          {item.suggesting && <p className="muted small"><span className="spinner" /> An agent is preparing choices for this. It usually takes a minute or two; the team keeps building meanwhile.</p>}
        </>
      )}
      {item.status === 'skipped' && !editing && <button type="button" className="link" onClick={() => setEditing(true)}>Decide it after all</button>}
      {error && <p className="bad-text small">{error}</p>}
    </div>
  );
}

/** While the team builds: the things only the owner can decide or prepare. */
export function SideCard({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const items = project.side?.items ?? [];
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0 || project.status === 'done') return null;
  const open = items.filter((x) => x.status === 'open');
  const settled = items.filter((x) => x.status !== 'open');
  if (open.length === 0 && !showAll) {
    return <p className="muted small side-done">Your list for this project is done ({settled.filter((x) => x.status === 'answered').length} decided). <button type="button" className="link" onClick={() => setShowAll(true)}>Show it</button></p>;
  }
  const building = project.stage === 'build';
  return (
    <section className="card side-card">
      <h3>{building ? "While I'm building for you, why not take a look at these" : 'Your list: things only you can decide or prepare'}</h3>
      <p className="muted small">
        {open.length} still open. None of this holds the team up: it builds with placeholders. {building ? 'Whatever you have decided when building ends is put into the product before testing.' : 'Building has ended, so what you decide now goes on the list for the next version.'}
      </p>
      <div className="side-items">
        {(showAll ? items : open).map((x) => <Item key={`${x.id}:${x.status}:${x.suggestions?.length ?? 0}:${x.suggesting ? 1 : 0}`} project={project} item={x} onChanged={onChanged} />)}
      </div>
      {settled.length > 0 && <p><button type="button" className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show only what is open' : `Show the ${settled.length} already settled`}</button></p>}
    </section>
  );
}
