import { useState } from 'react';
import type { IdeaDecision, Market } from '../shared/types.ts';

const CHOICES: [IdeaDecision, string][] = [['now', 'Build now'], ['later', 'Later'], ['no', 'Leave out']];
const COMMON: Record<Market['features'][number]['prevalence'], string> = { standard: 'nearly all have it', common: 'about half have it', rare: 'one or two have it', own: 'your own idea' };

const Source = ({ url }: { url?: string }) => (url ? <> <a href={url} target="_blank" rel="noreferrer noopener">source</a></> : null);

/**
 * The feature map: features down the side, similar products across the top.
 * With `onChoose`, each row carries the owner's three-way choice; without, it
 * shows what they decided.
 */
export function FeatureMap({ market, choices, onChoose }: { market: Market; choices?: Record<string, IdeaDecision>; onChoose?: (id: string, d: IdeaDecision) => void }) {
  if (market.features.length === 0) return null;
  return (
    <div className="fmap-wrap">
      <table className="fmap">
        <thead>
          <tr>
            <th scope="col">Feature</th>
            {market.products.map((p) => <th key={p.name} scope="col" className="fmap-p" title={p.what}>{p.name}</th>)}
            <th scope="col">{onChoose ? 'Your choice' : 'You chose'}</th>
          </tr>
        </thead>
        <tbody>
          {market.features.map((f) => {
            const chosen = choices?.[f.id] ?? f.decision ?? f.suggested;
            return (
              <tr key={f.id} className={`fmap-row ${chosen}`}>
                <th scope="row">
                  <strong>{f.name}</strong> <span className={`pill ${f.prevalence === 'standard' ? 'ok' : 'off'}`}>{COMMON[f.prevalence]}</span>
                  <span className="muted small fmap-what">{f.what}</span>
                  {f.why && <span className="muted small fmap-what">Suggested "{CHOICES.find(([d]) => d === f.suggested)![1].toLowerCase()}": {f.why}</span>}
                </th>
                {market.products.map((p) => <td key={p.name} className="fmap-p" aria-label={f.products.includes(p.name) ? `${p.name} has it` : `${p.name} does not`}>{f.products.includes(p.name) ? <span className="fmap-yes">●</span> : <span className="fmap-no">–</span>}</td>)}
                <td>
                  {onChoose ? (
                    <span className="fmap-choice" role="radiogroup" aria-label={`Your choice for ${f.name}`}>
                      {CHOICES.map(([d, label]) => (
                        <label key={d} className={chosen === d ? `on ${d}` : ''}>
                          <input type="radio" name={`f-${f.id}`} checked={chosen === d} onChange={() => onChoose(f.id, d)} />{label}{f.suggested === d && <small> (suggested)</small>}
                        </label>
                      ))}
                    </span>
                  ) : (
                    <span className={`pill ${chosen === 'now' ? 'ok' : 'off'}`}>{CHOICES.find(([d]) => d === chosen)![1]}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One card per similar product: what it is, who it is for, how it charges, what
 * it does well and where it falls short. With `onBetter`, each weakness can be
 * ticked: "mine should do this better".
 */
export function Competitors({ market, better, onBetter }: { market: Market; better?: string[]; onBetter?: (id: string) => void }) {
  if (market.products.length === 0) return null;
  const chosen = new Set((market.better ?? []).map((b) => `${b.product}|${b.text}`));
  return (
    <div className="competitors">
      {market.products.map((p, i) => (
        <div key={p.name} className="competitor">
          <h4>{p.name}<Source url={p.url} /></h4>
          <p>{p.what}</p>
          {p.who && <p className="muted small"><strong>For:</strong> {p.who}</p>}
          {p.pricing && <p className="muted small"><strong>Charges:</strong> {p.pricing}</p>}
          {p.strengths.length > 0 && <><span className="comp-k good">Does well</span><ul>{p.strengths.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {p.weaknesses.length > 0 && (
            <>
              <span className="comp-k weak">Falls short</span>
              <ul className={onBetter ? 'tickable' : ''}>
                {p.weaknesses.map((x, w) => {
                  const id = `W${i + 1}.${w + 1}`;
                  if (!onBetter) return <li key={x}>{x}{chosen.has(`${p.name}|${x}`) && <span className="pill ok">yours must do better</span>}</li>;
                  return <li key={x}><label><input type="checkbox" checked={better?.includes(id) ?? false} onChange={() => onBetter(id)} /> <span>{x}<small> Tick if yours should do this better.</small></span></label></li>;
                })}
              </ul>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/** Features the owner adds themselves: things no similar product has. */
export function OwnFeatures({ list, onChange }: { list: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => { const name = text.replace(/\s+/g, ' ').trim(); if (name.length > 1 && !list.includes(name)) onChange([...list, name].slice(0, 20)); setText(''); };
  return (
    <div className="own-features">
      <strong>Features of your own</strong>
      <p className="muted small">Something you want that none of these products has? Add it here. It joins the list as "Build now", and the analyst will ask you about it in detail.</p>
      {list.length > 0 && <ul>{list.map((f) => <li key={f}>{f} <button type="button" className="link" onClick={() => onChange(list.filter((x) => x !== f))}>Remove</button></li>)}</ul>}
      <div className="own-add">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="For example: remind the customer the day before" maxLength={200} />
        <button type="button" className="btn" disabled={text.trim().length < 2} onClick={add}>Add</button>
      </div>
    </div>
  );
}

/** Everything the researchers found besides the feature map. */
export function MarketFindings({ market }: { market: Market }) {
  return (
    <div className="market">
      {!market.checked && <p className="banner warn"><strong>Not checked against current sources.</strong> A researcher had no internet access, so this is from the agents' memory. Products, prices and features here may be out of date or wrong.</p>}
      {market.differ && <div className="market-box"><h4>Where your idea differs</h4><p>{market.differ}</p></div>}
      <div className="market-grid">
        {market.pricing && <div className="market-box"><h4>How such products charge</h4><p>{market.pricing}</p></div>}
        {market.complaints.length > 0 && (
          <div className="market-box">
            <h4>What their users complain about ({market.complaints.length})</h4>
            <ul>{market.complaints.map((c) => <li key={c.text}>"{c.text}"{c.about && <span className="muted small"> ({c.about})</span>}<Source url={c.source} />{c.decision && <span className="muted small fmap-what">For you to decide: {c.decision}</span>}</li>)}</ul>
          </div>
        )}
        {market.reusable.length > 0 && (
          <div className="market-box">
            <h4>Open-source the team could build on ({market.reusable.length})</h4>
            <ul>{market.reusable.map((r) => <li key={r.name}><strong>{r.name}</strong><Source url={r.url} />: {r.does}<span className="muted small fmap-what">Licence: {r.licence || 'not found'}. {r.maintained}</span>{r.caution && <span className="bad-text small fmap-what">Caution: {r.caution}</span>}</li>)}</ul>
          </div>
        )}
        {market.practices.length > 0 && (
          <div className="market-box">
            <h4>Good practice ({market.practices.length})</h4>
            <ul>{market.practices.map((c) => <li key={c.text}>{c.text}<Source url={c.source} />{c.decision && <span className="muted small fmap-what">For you to decide: {c.decision}</span>}</li>)}</ul>
          </div>
        )}
      </div>
      {market.notes.length > 0 && <p className="muted small">Notes from the researchers: {market.notes.join(' ')}</p>}
    </div>
  );
}
