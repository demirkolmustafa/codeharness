import type { IdeaDecision, Market } from '../shared/types.ts';

const CHOICES: [IdeaDecision, string][] = [['now', 'First version'], ['later', 'Later'], ['no', 'Not for us']];
const COMMON: Record<Market['features'][number]['prevalence'], string> = { standard: 'nearly all have it', common: 'about half have it', rare: 'one or two have it' };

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

/** Everything the researchers found besides the feature map. */
export function MarketFindings({ market }: { market: Market }) {
  return (
    <div className="market">
      {!market.checked && <p className="banner warn"><strong>Not checked against current sources.</strong> A researcher had no internet access, so this is from the agents' memory. Products, prices and features here may be out of date or wrong.</p>}
      {market.differ && <div className="market-box"><h4>Where your idea differs</h4><p>{market.differ}</p></div>}
      <div className="market-grid">
        {market.products.length > 0 && (
          <div className="market-box">
            <h4>Similar products ({market.products.length})</h4>
            <ul>{market.products.map((p) => <li key={p.name}><strong>{p.name}</strong><Source url={p.url} />: {p.what}{p.pricing && <span className="muted small"> Charges: {p.pricing}</span>}</li>)}</ul>
            {market.pricing && <p className="muted small"><strong>How such products charge:</strong> {market.pricing}</p>}
          </div>
        )}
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
