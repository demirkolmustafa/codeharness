import { Competitors, FeatureMap, MarketFindings } from './MarketView.tsx';
import { useState } from 'react';
import type { Example, Project, ScreenSketches } from '../shared/types.ts';
import { api } from './api.ts';

type El = ScreenSketches['screens'][number]['elements'][number];

/** One element of a screen, drawn as a rough shape with its real words. */
function Sketch({ el }: { el: El }) {
  const note = el.note ? <small className="sk-note">{el.note}</small> : null;
  switch (el.type) {
    case 'heading':
      return <div className="sk sk-heading">{el.label}{note}</div>;
    case 'input':
      return <div className="sk sk-field"><span className="sk-label">{el.label}</span><div className="sk-input" />{note}</div>;
    case 'button':
      return <div className="sk"><span className={`sk-button ${el.primary ? 'primary' : ''}`}>{el.label}</span>{note}</div>;
    case 'toggle':
      return <div className="sk sk-row"><span className="sk-toggle" /><span>{el.label}</span>{note}</div>;
    case 'choice':
      return <div className="sk sk-field"><span className="sk-label">{el.label}</span><div className="sk-choice">{(el.note ?? '').split(/[,/;]| or /).map((o) => o.trim()).filter(Boolean).slice(0, 4).map((o) => <span key={o}><i />{o}</span>)}</div></div>;
    case 'list':
      return <div className="sk sk-field"><span className="sk-label">{el.label}</span>{[0, 1, 2].map((i) => <div key={i} className="sk-item"><i /><span>{i === 0 ? (el.note ?? '') : ''}</span></div>)}</div>;
    case 'image':
      return <div className="sk"><div className="sk-image">{el.label}</div>{note}</div>;
    case 'badge':
      return <div className="sk"><span className="sk-badge">{el.label}</span>{note}</div>;
    case 'nav':
      return <div className="sk sk-nav">{el.label.split(/[,|·]/).map((l) => <span key={l}>{l.trim()}</span>)}</div>;
    case 'message':
      return <div className="sk sk-message">{el.label}{note}</div>;
    default:
      return <div className="sk sk-text">{el.label}{note}</div>;
  }
}

/** Sketches of every screen, with where a person can go from each. */
function Screens({ sketches }: { sketches: ScreenSketches }) {
  const [focus, setFocus] = useState<string>();
  const name = (id: string) => sketches.screens.find((s) => s.id === id)?.name ?? id;
  if (!sketches.applicable || sketches.screens.length === 0) return <p className="muted">This product has no screens to sketch: people use it another way, for example by typing commands.</p>;
  return (
    <div className="screens">
      {sketches.screens.map((s, i) => {
        const out = sketches.flows.filter((f) => f.from === s.id);
        const lit = focus !== undefined && (focus === s.id || sketches.flows.some((f) => f.from === focus && f.to === s.id));
        return (
          <figure key={s.id} id={`screen-${s.id}`} className={`screen ${focus === undefined ? '' : lit ? 'lit' : 'dim'}`} onMouseEnter={() => setFocus(s.id)} onMouseLeave={() => setFocus(undefined)}>
            <figcaption><span className="screen-n">{i + 1}</span> <strong>{s.name}</strong>{s.purpose && <span className="muted small"> {s.purpose}</span>}</figcaption>
            <div className="screen-frame">{s.elements.map((el, j) => <Sketch key={j} el={el} />)}</div>
            {out.length > 0 && (
              <ul className="screen-flows">
                {out.map((f, j) => <li key={j}><span className="muted">{f.action ?? 'then'}</span> <span aria-hidden="true">→</span> <a href={`#screen-${f.to}`} onClick={(e) => { e.preventDefault(); document.getElementById(`screen-${f.to}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>{name(f.to)}</a></li>)}
              </ul>
            )}
          </figure>
        );
      })}
    </div>
  );
}

const LIGHT = { passed: ['ok', 'a test proves it'], failed: ['bad', 'its test fails'], not_seen: ['off', 'no test has shown it yet'] } as const;

/** Each approved example as three panels: the situation, the action, the result. */
function ExampleCards({ project }: { project: Project }) {
  const evidence = (e: Example) => {
    for (const t of project.tickets) {
      const r = t.exampleResults?.[e.id];
      if (r) return r.state;
    }
    return 'not_seen' as const;
  };
  const ticketFor = (e: Example) => project.tickets.find((t) => t.examples.includes(e.id));
  const proven = project.examples.filter((e) => evidence(e) === 'passed').length;
  return (
    <>
      <p className="muted small">{project.examples.length} example(s){project.spec ? `, frozen at version ${project.spec.version}` : ', not approved yet'}. {proven} proven by a passing test so far.</p>
      <div className="examples">
        {project.examples.map((e) => {
          const [tone, words] = LIGHT[evidence(e)];
          const t = ticketFor(e);
          return (
            <article key={e.id} className="example">
              <header><span className="ex-id">{e.id}</span> <strong>{e.title}</strong><span className={`light ${tone}`} title={words} /><span className="muted small">{words}{t ? ` · built in ${t.id}` : ''}</span></header>
              <div className="panels">
                <div className="panel"><span className="panel-k">The situation</span><p>{e.given}</p></div>
                <div className="panel-arrow" aria-hidden="true">›</div>
                <div className="panel"><span className="panel-k">Someone does</span><p>{e.when}</p></div>
                <div className="panel-arrow" aria-hidden="true">›</div>
                <div className="panel result"><span className="panel-k">What must happen</span><p>{e.then}</p></div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/** What the product is, shown rather than described: its screens, and what it must do. */
export function ProductView({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const early = project.stage === 'discover' || project.stage === 'spec' || project.stage === 'ideas';
  const draw = async () => {
    setBusy(true);
    setError('');
    try {
      await api.drawVisuals(project.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <div>
      <section className="card">
        <h3>The screens, sketched</h3>
        {project.sketches ? (
          <>
            <p className="muted small">Rough sketches from the UX design, with the real words a user will read. They show what is on each screen and where a person can go from it, not colours or exact layout. Point at a screen to see where it leads.</p>
            <Screens sketches={project.sketches} />
          </>
        ) : (
          <>
            <p className="muted">{early ? 'The screens are sketched in the Architect stage, once the UX designer has described how people will use the product.' : 'This project has a UX design but no sketches of it yet.'}</p>
            {!early && <button className="btn primary" disabled={busy} onClick={draw}>{busy ? 'Drawing… this takes a few minutes' : 'Draw the pictures now'}</button>}
          </>
        )}
        {error && <p className="bad-text">{error}</p>}
      </section>
      {project.market && (project.market.products.length > 0 || project.market.complaints.length > 0 || project.market.reusable.length > 0) && (
        <section className="card">
          <h3>The market</h3>
          <p className="muted small">What similar products do, found before the specification was written, and how you sorted their features. The full record is in <code>docs/market.md</code>.</p>
          <Competitors market={project.market} />
          <FeatureMap market={project.market} />
          <MarketFindings market={project.market} />
        </section>
      )}
      {project.outcomes && project.outcomes.length > 0 && (
        <section className="card">
          <h3>What success looks like</h3>
          <p className="muted small">The signs you said would show this product is doing its job. Where a test can prove one, it is tied to an example below; otherwise only you can judge it.</p>
          <ul className="outcomes">
            {project.outcomes.map((o) => {
              const result = project.retrospective?.outcomes?.find((r) => r.statement === o.statement);
              return (
                <li key={o.id}>
                  <strong>{o.statement}</strong>
                  {result && <span className={`pill ${result.met === 'yes' ? 'ok' : result.met === 'no' ? 'bad' : ''}`}>{result.met === 'yes' ? 'Met' : result.met === 'no' ? 'Not met' : 'Not known yet'}</span>}
                  {o.measure && <div className="muted small">Measured by: {o.measure}</div>}
                  <div className="muted small">{o.examples.length > 0 ? `Proven by example ${o.examples.join(', ')}` : 'No test can prove this one: it needs your judgement.'}{result?.evidence ? ` ${result.evidence}` : ''}</div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="card">
        <h3>What it must do</h3>
        {project.examples.length === 0 ? <p className="muted">The examples of correct behaviour appear here once the specification is written.</p> : <ExampleCards project={project} />}
      </section>
    </div>
  );
}
