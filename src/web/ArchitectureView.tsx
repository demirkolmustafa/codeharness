import { useEffect, useMemo, useState } from 'react';
import { pathsOverlap } from '../shared/paths.ts';
import { LAYERS, type ArchMap, type Layer, type Project, type Ticket } from '../shared/types.ts';
import { api } from './api.ts';

const LAYER_LABEL: Record<Layer, string> = { people: 'People', screens: 'What they see', logic: 'The work behind it', data: 'What is kept', outside: 'Outside services' };
const W = 940;
const LEFT = 132;
const ROW = 118;
const BOX_W = 150;
const BOX_H = 56;

type State = 'none' | 'todo' | 'building' | 'done' | 'stuck';
const STATE_LABEL: Record<State, string> = { none: 'no ticket builds this', todo: 'not started', building: 'being built', done: 'built', stuck: 'stuck' };

/** Which tickets build a part, and what that says about the part. */
function ticketsOf(node: ArchMap['nodes'][number], tickets: Ticket[]): Ticket[] {
  return node.paths.length === 0 ? [] : tickets.filter((t) => t.kind !== 'refactor' && t.allowedPaths.length > 0 && pathsOverlap(node.paths, t.allowedPaths));
}
function stateOf(mine: Ticket[]): State {
  if (mine.length === 0) return 'none';
  if (mine.some((t) => t.status === 'blocked')) return 'stuck';
  if (mine.every((t) => t.status === 'done')) return 'done';
  if (mine.some((t) => t.status !== 'todo')) return 'building';
  return 'todo';
}

/** Place the boxes: five rows, each row spread evenly, ordered so that connected boxes sit near each other. */
function layout(map: ArchMap) {
  const rows = LAYERS.map((layer) => map.nodes.filter((n) => n.layer === layer));
  const pos = new Map<string, { x: number; y: number }>();
  const neighbours = (id: string) => map.links.filter((l) => l.from === id || l.to === id).map((l) => (l.from === id ? l.to : l.from));
  let y = 34;
  rows.forEach((row) => {
    if (row.length === 0) return;
    // A box goes under (or over) the average position of the boxes it is connected to in the rows already placed.
    const wish = (id: string) => {
      const xs = neighbours(id).map((n) => pos.get(n)?.x).filter((x): x is number => x !== undefined);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN;
    };
    const ordered = [...row].sort((a, b) => (Number.isNaN(wish(a.id)) ? 1e9 : wish(a.id)) - (Number.isNaN(wish(b.id)) ? 1e9 : wish(b.id)));
    const usable = W - LEFT - 16;
    ordered.forEach((n, i) => pos.set(n.id, { x: LEFT + ((i + 0.5) * usable) / ordered.length, y: y + BOX_H / 2 }));
    y += ROW;
  });
  return { pos, height: y - ROW + BOX_H + 40, rows };
}

function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  if (Math.abs(a.y - b.y) < 4) {
    // Two boxes in the same row: an arc over the top of the row.
    const lift = 34 + Math.min(40, Math.abs(a.x - b.x) / 8);
    return `M ${a.x} ${a.y - BOX_H / 2} C ${a.x} ${a.y - BOX_H / 2 - lift}, ${b.x} ${b.y - BOX_H / 2 - lift}, ${b.x} ${b.y - BOX_H / 2}`;
  }
  const down = b.y > a.y;
  const [y1, y2] = [a.y + (down ? BOX_H / 2 : -BOX_H / 2), b.y + (down ? -BOX_H / 2 : BOX_H / 2)];
  const mid = (y1 + y2) / 2;
  return `M ${a.x} ${y1} C ${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${y2}`;
}

/** Break a name over two lines so it fits its box. */
function lines(name: string): string[] {
  if (name.length <= 18) return [name];
  const words = name.split(' ');
  let first = '';
  while (words.length > 1 && (first + ' ' + words[0]).trim().length <= 18) first = (first + ' ' + words.shift()).trim();
  const rest = words.join(' ');
  return [first || rest.slice(0, 18), (first ? rest : rest.slice(18)).slice(0, 20)];
}

/** The architecture as a picture the owner can click through. */
export function ArchitectureView({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const map = project.archMap;
  const [selected, setSelected] = useState<string>();
  const [walk, setWalk] = useState(-1);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const placed = useMemo(() => (map ? layout(map) : undefined), [map]);
  const steps = map && walk >= 0 ? (map.walkthroughs[walk]?.steps ?? []) : [];

  useEffect(() => {
    if (!playing) return;
    if (step >= steps.length - 1) return setPlaying(false);
    const t = setTimeout(() => setStep((s) => s + 1), 2600);
    return () => clearTimeout(t);
  }, [playing, step, steps.length]);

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

  if (!map || !placed) {
    return (
      <section className="card">
        <h3>The system as a picture</h3>
        <p className="muted">Once the architecture is decided, it is drawn here: the parts of the system in five rows, what passes between them, and one action followed step by step.</p>
        <p className="muted">{project.stage === 'discover' || project.stage === 'spec' || project.stage === 'ideas' ? 'The architecture has not been decided yet; that happens in the Architect stage.' : 'This project has an architecture but no picture of it yet.'}</p>
        {!(project.stage === 'discover' || project.stage === 'spec' || project.stage === 'ideas') && <button className="btn primary" disabled={busy} onClick={draw}>{busy ? 'Drawing… this takes a few minutes' : 'Draw the pictures now'}</button>}
        {error && <p className="bad-text">{error}</p>}
      </section>
    );
  }

  const { pos, height, rows } = placed;
  const node = map.nodes.find((n) => n.id === selected);
  const current = steps[step];
  const previous = step > 0 ? steps[step - 1] : undefined;
  const onPath = new Set(steps.slice(0, step + 1).map((s) => s.node));
  const stateById = new Map(map.nodes.map((n) => [n.id, stateOf(ticketsOf(n, project.tickets))]));
  const decisionsOf = (id: string) => map.decisions.filter((d) => d.node === id);
  const isStepLink = (l: { from: string; to: string }) => !!current && !!previous && ((l.from === previous.node && l.to === current.node) || (l.to === previous.node && l.from === current.node));
  const counts = (['done', 'building', 'stuck', 'todo'] as const).map((s) => [s, [...stateById.values()].filter((v) => v === s).length] as const).filter(([, n]) => n > 0);

  return (
    <section className="card arch">
      <div className="arch-head">
        <div>
          <h3>{map.title ?? 'The system as a picture'}</h3>
          <p className="muted small">Read it top to bottom: people use what they see, which asks the work behind it, which keeps things and calls outside services. Click a box to read about it.</p>
        </div>
        <button className="btn small" disabled={busy} onClick={draw} title="Has the architect read the project again and draw both pictures afresh. One agent run each.">{busy ? 'Drawing…' : 'Draw again'}</button>
      </div>
      {error && <p className="bad-text">{error}</p>}

      {map.walkthroughs.length > 0 && (
        <div className="walk">
          <label>
            <span>Follow one action through the system</span>
            <select value={walk} onChange={(e) => { setWalk(Number(e.target.value)); setStep(0); setPlaying(false); setSelected(undefined); }}>
              <option value={-1}>Choose an action…</option>
              {map.walkthroughs.map((w, i) => <option key={i} value={i}>{w.example ? `${w.example}: ` : ''}{w.title}</option>)}
            </select>
          </label>
          {walk >= 0 && (
            <div className="walk-controls">
              <button className="btn small" disabled={step === 0} onClick={() => { setPlaying(false); setStep(step - 1); }}>Back</button>
              <button className="btn small primary" disabled={step >= steps.length - 1} onClick={() => { setPlaying(false); setStep(step + 1); }}>Next</button>
              <button className="btn small" onClick={() => { if (step >= steps.length - 1) setStep(0); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play'}</button>
              <span className="muted small">Step {step + 1} of {steps.length}</span>
            </div>
          )}
        </div>
      )}
      {current && <p className="walk-caption" aria-live="polite"><span className="walk-n">{step + 1}</span> <strong>{map.nodes.find((n) => n.id === current.node)?.name}:</strong> {current.text}</p>}

      <div className="arch-body">
        <svg viewBox={`0 0 ${W} ${height}`} className="arch-svg" role="img" aria-label={`Map of the system: ${map.nodes.map((n) => n.name).join(', ')}`}>
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="arch-arrow" /></marker>
            <marker id="arrow-hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="arch-arrow hot" /></marker>
          </defs>
          {(() => {
            let y = 34;
            return rows.map((row, i) => {
              if (row.length === 0) return null;
              const band = <g key={LAYERS[i]}><rect x={4} y={y - 16} width={W - 8} height={BOX_H + 32} rx={10} className={`arch-band band-${i % 2}`} /><text x={16} y={y + BOX_H / 2 + 4} className="arch-layer">{LAYER_LABEL[LAYERS[i]!]}</text></g>;
              y += ROW;
              return band;
            });
          })()}
          {map.links.map((l, i) => {
            const [a, b] = [pos.get(l.from), pos.get(l.to)];
            if (!a || !b) return null;
            const hot = isStepLink(l);
            const near = selected !== undefined && (l.from === selected || l.to === selected);
            const flip = hot && previous?.node === l.to; // the action travels against the way the line was written
            const d = flip ? curve(b, a) : curve(a, b);
            const mid = { x: (a.x + b.x) / 2, y: Math.abs(a.y - b.y) < 4 ? a.y - BOX_H / 2 - 30 : (a.y + b.y) / 2 };
            return (
              <g key={i} className={`arch-link ${hot ? 'hot' : ''} ${near ? 'near' : ''} ${walk >= 0 && !hot ? 'dim' : ''}`}>
                <path d={d} markerEnd={`url(#${hot ? 'arrow-hot' : 'arrow'})`} />
                {l.label && (hot || near) && <text x={mid.x} y={mid.y} textAnchor="middle" className="arch-link-label">{l.label}</text>}
              </g>
            );
          })}
          {map.nodes.map((n) => {
            const p = pos.get(n.id);
            if (!p) return null;
            const st = stateById.get(n.id)!;
            const active = current?.node === n.id;
            const text = lines(n.name);
            const pins = decisionsOf(n.id).length;
            return (
              <g key={n.id} className={`arch-node s-${st} ${selected === n.id ? 'selected' : ''} ${active ? 'active' : ''} ${walk >= 0 && !onPath.has(n.id) ? 'dim' : ''}`} transform={`translate(${p.x - BOX_W / 2}, ${p.y - BOX_H / 2})`} tabIndex={0} role="button" aria-label={`${n.name}, ${STATE_LABEL[st]}`} onClick={() => setSelected(selected === n.id ? undefined : n.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(selected === n.id ? undefined : n.id); } }}>
                <rect width={BOX_W} height={BOX_H} rx={n.layer === 'people' ? 28 : 9} />
                {text.map((t, i) => <text key={i} x={BOX_W / 2} y={BOX_H / 2 + 4 + (i - (text.length - 1) / 2) * 15} textAnchor="middle">{t}</text>)}
                {st !== 'none' && <circle cx={12} cy={12} r={5} className="arch-dot" />}
                {pins > 0 && <g transform={`translate(${BOX_W - 12}, 2)`}><circle r={9} className="arch-pin" /><text textAnchor="middle" y={4} className="arch-pin-n">{pins}</text></g>}
              </g>
            );
          })}
        </svg>

        <aside className="arch-side">
          {node ? (
            <>
              <h4>{node.name}</h4>
              <p className="muted small">{LAYER_LABEL[node.layer]} · {STATE_LABEL[stateById.get(node.id)!]}</p>
              <p>{node.does}</p>
              {node.why && <p><strong>Why it is a part of its own:</strong> {node.why}</p>}
              {node.holds && <p><strong>What it keeps or sends:</strong> {node.holds}</p>}
              {ticketsOf(node, project.tickets).length > 0 && (
                <>
                  <strong>Tickets that build it</strong>
                  <ul className="findings">{ticketsOf(node, project.tickets).map((t) => <li key={t.id}><span className={`pill ${t.status === 'done' ? 'ok' : t.status === 'blocked' ? 'bad' : t.status === 'todo' ? 'off' : 'sev-medium'}`}>{t.status.replace(/_/g, ' ')}</span> {t.id} {t.title}</li>)}</ul>
                </>
              )}
              {decisionsOf(node.id).map((d) => <Decision key={d.title} d={d} />)}
            </>
          ) : (
            <>
              <h4>How to read this</h4>
              <ul className="arch-legend">
                <li><i className="lg s-done" /> built</li>
                <li><i className="lg s-building" /> being built</li>
                <li><i className="lg s-stuck" /> stuck</li>
                <li><i className="lg s-todo" /> not started</li>
                <li><i className="lg pin" /> a number: big decisions about that part</li>
              </ul>
              {counts.length > 0 && <p className="muted small">Right now: {counts.map(([s, n]) => `${n} ${STATE_LABEL[s]}`).join(', ')}.</p>}
              <p className="muted small">Lines show what passes between two parts. Click a box to see what it does, which tickets build it and the decisions made about it.</p>
            </>
          )}
        </aside>
      </div>

      {project.designs && (
        <details className="evidence" open={project.designs.chosen === undefined}>
          <summary>The core of the product, designed {project.designs.options.length} ways</summary>
          <p className="muted small">Designers who did not see each other's work each designed the heart of the product in a different direction. {project.designs.chosen === 0 ? 'The architect combined them.' : project.designs.chosen ? `The architect chose number ${project.designs.chosen}.` : 'The architect had all of them to hand.'} {project.designs.why}</p>
          <div className="designs">
            {project.designs.options.map((o, i) => (
              <div key={o.direction} className={`design ${project.designs!.chosen === i + 1 ? 'chosen' : ''}`}>
                <strong>{i + 1}. {o.direction}</strong>{project.designs!.chosen === i + 1 && <span className="pill ok">chosen</span>}
                <p>{o.forOwner}</p>
                {o.strengths.length > 0 && <p className="small"><em>Good at:</em> {o.strengths.join(' ')}</p>}
                {o.costs.length > 0 && <p className="small"><em>The price:</em> {o.costs.join(' ')}</p>}
                <details className="small tech-only"><summary>For developers</summary><p>{o.module}: {o.purpose}</p><pre>{o.interface}</pre><pre>{o.usage}</pre><p>Hides: {o.hides}</p></details>
              </div>
            ))}
          </div>
        </details>
      )}
      {project.research && project.research.findings.length > 0 && (
        <details className="evidence">
          <summary>Facts looked up before designing ({project.research.findings.length}){project.research.checked ? '' : ': not checked against current sources'}</summary>
          {!project.research.checked && <p className="bad-text small">The agent had no internet access, so these are from its memory and may be out of date.</p>}
          <ul>{project.research.findings.map((f) => <li key={f.question}><strong>{f.question}</strong> {f.answer}{f.source && <> <a href={f.source} target="_blank" rel="noreferrer noopener">source</a></>}</li>)}</ul>
          <p className="muted small">The full notes are in <code>docs/research.md</code>.</p>
        </details>
      )}

      {project.threats && project.threats.threats.length > 0 && (
        <details className="evidence">
          <summary>How it could be attacked, and what stops it ({project.threats.threats.length})</summary>
          {project.threats.assets.length > 0 && <p className="muted small">What must be protected: {project.threats.assets.join('; ')}.</p>}
          <div className="decisions">
            {project.threats.threats.map((t) => (
              <div key={t.id} className="decision">
                <strong>{t.id} {t.title}</strong> <span className={`pill sev-${t.severity}`}>{t.severity}</span>
                <dl>
                  {t.who && <div><dt>Who</dt><dd>{t.who}</dd></div>}
                  {t.how && <div><dt>How</dt><dd>{t.how}</dd></div>}
                  {t.harm && <div><dt>What would be lost</dt><dd>{t.harm}</dd></div>}
                  <div><dt>What stops it</dt><dd>{t.protection}</dd></div>
                </dl>
              </div>
            ))}
          </div>
          <p className="muted small">Written before anything was built. Each protection is built by a ticket, and the security audit checks every one at the end.</p>
        </details>
      )}

      {map.decisions.length > 0 && (
        <details className="evidence">
          <summary>All {map.decisions.length} big decision(s), with what each costs and what would be hard to change</summary>
          <div className="decisions">{map.decisions.map((d) => <Decision key={d.title} d={d} where={map.nodes.find((n) => n.id === d.node)?.name} />)}</div>
        </details>
      )}
    </section>
  );
}

function Decision({ d, where }: { d: ArchMap['decisions'][number]; where?: string }) {
  return (
    <div className="decision">
      <strong>{d.title}</strong>{where && <span className="muted small"> · {where}</span>}
      <dl>
        {d.chose && <div><dt>Chosen</dt><dd>{d.chose}</dd></div>}
        {d.rejected && <div><dt>Instead of</dt><dd>{d.rejected}</dd></div>}
        {d.cost && <div><dt>Cost</dt><dd>{d.cost}</dd></div>}
        {d.lockIn && <div><dt>Hard to change later</dt><dd>{d.lockIn}</dd></div>}
      </dl>
    </div>
  );
}
