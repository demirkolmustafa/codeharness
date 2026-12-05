import { useEffect, useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import { proofOf, reach, realSummary, seen, type Reach } from '../shared/real.ts';
import type { Approval, Project, RealPlace, RealResult, RealVisit, Settings } from '../shared/types.ts';
import { api, type KeyView } from './api.ts';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- an agent asks for permission, in the moment ----------

/** One request from an agent to change something on a real site, with the three answers the owner can give. */
function Asking({ project, a, onChanged }: { project: Project; a: Approval; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(tick);
  }, []);
  const answer = (decision: 'once' | 'project' | 'no') => {
    setBusy(true);
    setError('');
    api.answerApproval(project.id, a.id, decision).then(onChanged).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const left = a.waitsUntil ? Math.max(0, Math.round((new Date(a.waitsUntil).getTime() - now) / 60_000)) : undefined;
  return (
    <section className="card asking" role="alert">
      <h3>An agent is asking for your permission</h3>
      <p>
        The <strong>{ROLE_INFO[a.role].title}</strong> wants to change something on <strong>{a.site}</strong>.
        {a.waitsUntil && <> It waits until {time(a.waitsUntil)}{left !== undefined && left > 0 ? ` (about ${left} more minute${left === 1 ? '' : 's'})` : ''}, then carries on without this step.</>}
      </p>
      <div className="asking-said">
        <span className="proof-k">What it says it will do, in its own words</span>
        <span>{a.action}</span>
        {a.why && <><span className="proof-k">Why it says it needs to</span><span>{a.why}</span></>}
      </div>
      <div className="asking-buttons">
        <button type="button" className="btn primary" disabled={busy} onClick={() => answer('once')}>Allow this one step ({a.minutes ?? 5} minutes)</button>
        <button type="button" className="btn" disabled={busy} onClick={() => answer('project')}>Allow {a.site} for this whole project</button>
        <button type="button" className="btn" disabled={busy} onClick={() => answer('no')}>No</button>
      </div>
      {error && <p className="bad-text small">{error}</p>}
      <ul className="muted small asking-notes">
        <li>Reading pages never needs your permission. This is about posting, sending, saving or buying.</li>
        <li>If you allow it, the harness lets this agent's browser send changes to {a.site} for that time. That covers the step it asked for, and also what the site's own pages send in the background meanwhile. You are shown here what was really sent.</li>
        <li>The words above are the agent's own. The harness cannot check that it does only that. Allow it only on an account you are willing to have changed.</li>
      </ul>
    </section>
  );
}

const ANSWER: Record<Exclude<Approval['status'], 'pending'>, string> = { once: 'You allowed one step', project: 'You unlocked the site for this project', no: 'You said no', missed: 'Nobody answered in time, so it was left out' };

/** What happened to one request after it was answered: the answer, and what the browser then really sent. */
function Answered({ a }: { a: Approval }) {
  return (
    <li>
      <strong>{ANSWER[a.status as Exclude<Approval['status'], 'pending'>]}</strong>: the {ROLE_INFO[a.role].title} on {a.site}, {day(a.at)} {time(a.at)}. <span className="muted">It asked to: {a.action}</span>
      {a.status === 'once' && (
        <span className="muted small"> {a.sent?.length ? `Its browser then sent ${count(a.sent.length, 'change')} there: ${a.sent.slice(0, 4).map((s) => `${s.method} ${s.path}`).join(', ')}${a.sent.length > 4 ? ', and more' : ''}.` : 'Its browser sent no change there while the permission was open.'}</span>
      )}
      {a.note && <span className="muted small"> {a.note}</span>}
    </li>
  );
}

/** Shown above everything else on a project's page: an agent that waits for the owner waits only minutes. */
export function ApprovalCards({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const all = project.approvals ?? [];
  const pending = all.filter((a) => a.status === 'pending');
  // What was answered in the last quarter of an hour stays in view, so the owner sees what came of it.
  const fresh = all.filter((a) => a.status !== 'pending' && Date.now() - new Date(a.decidedAt ?? a.at).getTime() < 15 * 60_000).slice(-3);
  if (pending.length === 0 && fresh.length === 0) return null;
  return (
    <>
      {pending.map((a) => <Asking key={a.id} project={project} a={a} onChanged={onChanged} />)}
      {fresh.length > 0 && <ul className="answered small">{fresh.map((a) => <Answered key={a.id} a={a} />)}</ul>}
    </>
  );
}

// ---------- the real thing: what the product depends on outside this computer ----------

const TONE = { unknown: 'off', none: 'off', real: 'ok', part: 'warn', copy: 'warn', failed: 'bad' } as const;
const LABEL = { unknown: 'Not listed yet', none: 'Nothing outside needed', real: 'Checked on the real thing', part: 'Partly checked on the real thing', copy: 'Shown on copies only', failed: 'Does not work on the real thing yet' } as const;

/** What one visit showed at one place, in a sentence, with the harness's own count beside the tester's words. */
function Visit({ place, result, kind }: { place: RealPlace; result?: RealResult; kind: 'look' | 'live' }) {
  const how = seen(place, result);
  if (!result) return <span className="muted">{kind === 'look' ? 'Not looked at yet.' : 'Not tried yet.'}</span>;
  if (how === 'no') return <span><span className="pill warn">not seen</span> {result.why}</span>;
  const verdict = kind === 'live' ? (result.result === 'works' ? <span className="pill ok">works</span> : result.result === 'fails' ? <span className="pill bad">does not work</span> : result.result === 'partly' ? <span className="pill warn">works in part</span> : <span className="pill off">no verdict</span>) : <span className="pill ok">seen</span>;
  return (
    <span>
      {verdict} {result.saw}
      <span className="muted small">
        {' '}
        {how === 'reported' ? 'This is the tester\'s report. A service is called from a program, so the harness has no count of its own.' : how === 'walls' ? `The harness counted ${count(result.pages, 'page')} opened there, and every one looked like a sign-in page. Look at the pictures before relying on this.` : `The harness counted ${count(result.pages, 'page')} opened on the real site.`}
        {how !== 'reported' && result.signedIn !== undefined && ` The tester says its browser was signed ${result.signedIn ? 'in' : 'out'} there.`}
        {result.blocked > 0 && ` The harness stopped ${count(result.blocked, 'request')} there that could have changed something.`}
      </span>
      {result.surprises && result.surprises.length > 0 && <ul className="small">{result.surprises.map((s) => <li key={s}><strong>Different from the design:</strong> {s}</li>)}</ul>}
      {result.examples && result.examples.length > 0 && <span className="small real-examples">{result.examples.map((e) => <span key={e.id} className={`pill ${e.result === 'worked' ? 'ok' : e.result === 'failed' ? 'bad' : 'off'}`} title={e.note}>{e.id}: {e.result.replace('_', ' ')}</span>)}</span>}
    </span>
  );
}

function Place({ project, place, can, onChanged, onBrowser }: { project: Project; place: RealPlace; can?: Reach; onChanged: () => void; onBrowser: () => void }) {
  const [error, setError] = useState('');
  const run = (work: () => Promise<unknown>) => { setError(''); work().then(onChanged).catch((e: Error) => setError(e.message)); };
  const look = project.real?.look?.places.find((r) => r.id === place.id);
  const live = project.real?.live?.places.find((r) => r.id === place.id);
  return (
    <div className={`real-place ${place.check ? '' : 'unticked'}`}>
      <div className="side-head">
        <label className="row-check"><input type="checkbox" checked={place.check} onChange={(e) => run(() => api.editReal(project.id, { action: 'check', place: place.id, check: e.target.checked }))} /> <strong>{place.name}</strong></label>
        <span className="pill off">{place.kind === 'site' ? 'a site' : 'a service'}</span>
        {place.host && <span className="muted small">{place.host}</span>}
        {place.signIn && <span className="pill off">needs a sign-in</span>}
        {place.by === 'owner' && <button type="button" className="link" onClick={() => run(() => api.editReal(project.id, { action: 'remove', place: place.id }))}>Take it off the list</button>}
      </div>
      {place.what && <span>{place.what}</span>}
      {place.check && (
        <>
          {can && (
            <span className={can.can && !can.signedOut ? 'muted small' : 'real-cannot small'}>
              <strong>{can.can ? (can.signedOut ? 'The team can get there, signed out only.' : 'The team can get there.') : 'The team cannot get there yet.'}</strong> {can.say} {can.fix}
              {can.missing === 'browser' && <> <button type="button" className="btn small" onClick={onBrowser}>Switch the browser on for testers</button></>}
            </span>
          )}
          <div className="real-visits">
            <span className="proof-k">Before building</span><Visit place={place} result={look} kind="look" />
            <span className="proof-k">The finished product</span><Visit place={place} result={live} kind="live" />
          </div>
        </>
      )}
      {!place.check && <span className="muted small">Left alone: nobody looks at it or tries the product on it.</span>}
      {error && <p className="bad-text small">{error}</p>}
    </div>
  );
}

/** A locked field for one key. What is typed goes to the harness's own locked file; the page is never handed it back. */
function KeyRow({ project, name, what, how, status, onStored }: { project: Project; name: string; what?: string; how?: string; status?: KeyView['keys'][number]; onStored: (view: KeyView) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const run = (work: () => Promise<KeyView>) => { setError(''); work().then((v) => { setValue(''); onStored(v); }).catch((e: Error) => setError(e.message)); };
  return (
    <div className={`real-key ${status?.set ? 'stored' : ''}`}>
      <div className="side-head">
        <code>{name}</code>
        {status?.set ? <span className="pill ok">stored{status.ending ? `, ends in ${status.ending}` : ''}{status.at ? `, ${day(status.at)}` : ''}</span> : <span className="pill warn">not stored</span>}
      </div>
      {what && <span>{what}</span>}
      {how && <details className="small"><summary>How to get one</summary><p className="real-how">{how}</p></details>}
      <div className="side-answer">
        <input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder={status?.set ? 'Paste a new key to replace the stored one' : 'Paste the key here'} aria-label={`Key ${name}`} />
        <button type="button" className="btn primary" disabled={value.trim().length < 8} onClick={() => run(() => api.storeKey(project.id, name, value))}>{status?.set ? 'Replace' : 'Store'}</button>
        {status?.set && <button type="button" className="link" onClick={() => run(() => api.removeKey(project.id, name))}>Remove</button>}
      </div>
      {error && <p className="bad-text small">{error}</p>}
    </div>
  );
}

function Pictures({ project, visit, words }: { project: Project; visit?: RealVisit; words: string }) {
  const run = visit?.runId ? project.runs.find((r) => r.id === visit.runId) : undefined;
  if (!run?.shots?.length) return null;
  return (
    <div className="shots">
      <p className="muted small">{words} ({day(visit!.at)}). Select one to see it full size.</p>
      <div className="shot-row">{run.shots.slice(-6).map((f) => <a key={f} href={`/api/projects/${project.id}/runs/${run.id}/shots/${f}`} target="_blank" rel="noreferrer"><img src={`/api/projects/${project.id}/runs/${run.id}/shots/${f}`} alt="A picture the tester took of its browser" loading="lazy" /></a>)}</div>
    </div>
  );
}

const RUNNING = { list: 'The architect is working out what this product needs outside this computer.', look: 'A tester is looking at the real places now.', live: 'A tester is trying the finished product on the real places now.' } as const;
const BUILT = ['improve', 'verify', 'security', 'document', 'done'];

/**
 * The real sites and services a product depends on: whether the team can get
 * to them, what it saw there, whether the finished product works there, and
 * the keys it needs. One line when all is well; the detail is a click away.
 */
export function RealCard({ project, docs, onChanged }: { project: Project; docs: string[]; onChanged: () => void }) {
  const real = project.real;
  const [settings, setSettings] = useState<Settings>();
  const [keys, setKeys] = useState<KeyView>();
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ kind: 'site' as 'site' | 'service', name: '', host: '', what: '', signIn: false, page: '' });
  const [newKey, setNewKey] = useState('');
  const count = real?.keys.length ?? 0;
  useEffect(() => { api.meta().then((m) => setSettings(m.settings)).catch(() => undefined); }, []);
  useEffect(() => { api.keys(project.id).then(setKeys).catch(() => undefined); }, [project.id, count]);

  const hasDesign = docs.includes('docs/architecture.md');
  if (!real && !hasDesign) return null; // nothing to say before there is a design
  const run = (work: () => Promise<unknown>) => { setError(''); work().then(onChanged).catch((e: Error) => setError(e.message)); };
  const summary = realSummary(project);
  const places = real?.places ?? [];
  const stored = (keys?.keys ?? []).filter((k) => k.set).map((k) => k.name);
  const ready = settings !== undefined && keys !== undefined;
  const can = new Map<string, Reach>(ready ? places.map((p) => [p.id, reach(p, settings, stored, project.demo)]) : []);
  const lackingKeys = ready ? (real?.keys ?? []).filter((k) => !stored.includes(k.name)) : [];
  const blocked = places.filter((p) => p.check && can.has(p.id) && (!can.get(p.id)!.can || can.get(p.id)!.signedOut));
  const browserOn = () => run(() => api.browserOn().then(setSettings));
  const built = BUILT.includes(project.stage);
  const ticked = places.some((p) => p.check);

  // Nothing outside this computer: one quiet line, and a way to say otherwise.
  if (real?.listed && places.length === 0 && count === 0 && !adding) {
    return <p className="muted small side-done">The real thing: this product needs nothing outside this computer, so its tests used the real product. <button type="button" className="link" onClick={() => setAdding(true)}>It does depend on a site or service</button></p>;
  }

  // What the owner can do now, at most three things, outside the fold.
  const todo: React.ReactNode[] = [];
  if (!real?.listed && !real?.running) todo.push(<li key="list">Nobody has listed yet what this product needs outside this computer. <button type="button" className="btn small" onClick={() => run(() => api.runReal(project.id, 'list'))}>Have the architect list it</button></li>);
  if (blocked.some((p) => can.get(p.id)!.missing === 'browser')) todo.push(<li key="browser">The team has no browser, so it cannot open {blocked.filter((p) => can.get(p.id)!.missing === 'browser').map((p) => p.name).join(', ')}. <button type="button" className="btn small" onClick={browserOn}>Switch the browser on for testers</button></li>);
  for (const p of blocked.filter((x) => can.get(x.id)!.missing !== 'browser' && can.get(x.id)!.missing !== 'keys').slice(0, 2)) todo.push(<li key={p.id}><strong>{p.name}:</strong> {can.get(p.id)!.say} {can.get(p.id)!.fix}</li>);
  if (lackingKeys.length) todo.push(<li key="keys">{lackingKeys.length === 1 ? 'One key is' : `${lackingKeys.length} keys are`} not stored yet: {lackingKeys.map((k) => k.name).join(', ')}. Open the details below to store {lackingKeys.length === 1 ? 'it' : 'them'}.</li>);

  return (
    <section className={`card real-card ${TONE[summary.kind]}`}>
      <div className="side-head">
        <h3>The real thing</h3>
        <span className={`pill ${TONE[summary.kind]}`}>{LABEL[summary.kind]}</span>
      </div>
      <p>{summary.say}</p>
      <p className="muted small">The team's own tests run against copies of outside sites and services, which the team writes itself. A copy can be wrong. Here you see what was checked against the real ones, counted by the harness and not only reported by an agent.</p>
      {real?.running && <p><span className="spinner" /> {RUNNING[real.running]} This can take several minutes; the team keeps working meanwhile.</p>}
      {real?.failed && !real.running && <p className="banner warn small">That could not be done: {real.failed}</p>}
      {todo.length > 0 && <><strong className="small">What you can do</strong><ul className="real-todo small">{todo.slice(0, 3)}</ul></>}
      {error && <p className="bad-text small">{error}</p>}

      <details className="fold" open={adding || undefined}>
        <summary>The places, the keys and what was seen ({places.length} place{places.length === 1 ? '' : 's'}, {count} key{count === 1 ? '' : 's'})</summary>

        {places.length > 0 && <div className="side-items">{places.map((p) => <Place key={p.id} project={project} place={p} can={can.get(p.id)} onChanged={onChanged} onBrowser={browserOn} />)}</div>}
        {places.length === 0 && <p className="muted small">No place is listed.</p>}

        <p className="real-actions">
          <button type="button" className="btn" disabled={!!real?.running || !ticked} title={ticked ? '' : 'Tick a place first.'} onClick={() => run(() => api.runReal(project.id, 'look'))}>Look now</button>
          <button type="button" className="btn" disabled={!!real?.running || !ticked || !built} title={built ? '' : 'Possible once the team has built every ticket.'} onClick={() => run(() => api.runReal(project.id, 'live'))}>Check the finished product now</button>
          {hasDesign && real?.listed && <button type="button" className="link" disabled={!!real.running} onClick={() => run(() => api.runReal(project.id, 'list'))}>Make the list again</button>}
          <button type="button" className="link" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add a place the team did not list'}</button>
        </p>
        <p className="muted small">"Look now" sends a tester to see what is really there. Its notes reach the team from its next step on. {built ? '"Check the finished product now" tries the product on the real places; nothing in the product is changed by it.' : 'The finished product is tried on the real places by itself, in the Test stage.'}</p>

        {adding && (
          <div className="real-add">
            <label className="field inline"><span>It is</span>
              <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as 'site' | 'service' })}><option value="site">a site the product reads or acts on</option><option value="service">a service the product calls</option></select>
            </label>
            <label className="field"><span>What people call it</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="for example: Example Feed" /></label>
            <label className="field"><span>Its site name{draft.kind === 'service' ? ' (optional)' : ''}</span><input value={draft.host} onChange={(e) => setDraft({ ...draft, host: e.target.value })} placeholder="for example: example.com" /></label>
            <label className="field"><span>What the product does there (optional)</span><input value={draft.what} onChange={(e) => setDraft({ ...draft, what: e.target.value })} /></label>
            {draft.kind === 'site' && <label className="field"><span>A page worth opening (optional). Never one that names a private person.</span><input value={draft.page} onChange={(e) => setDraft({ ...draft, page: e.target.value })} placeholder="https://www.example.com/..." /></label>}
            {draft.kind === 'site' && <label className="row-check"><input type="checkbox" checked={draft.signIn} onChange={(e) => setDraft({ ...draft, signIn: e.target.checked })} /> A person has to be signed in to see what the product needs</label>}
            <button type="button" className="btn primary" disabled={!draft.name.trim()} onClick={() => run(() => api.editReal(project.id, { action: 'add', kind: draft.kind, name: draft.name, host: draft.host, what: draft.what, signIn: draft.signIn, pages: draft.page.trim() ? [draft.page] : [] }).then(() => { setAdding(false); setDraft({ kind: 'site', name: '', host: '', what: '', signIn: false, page: '' }); }))}>Add it</button>
          </div>
        )}

        <h4>Keys for the real services</h4>
        <ul className="muted small real-keys-notes">
          <li>A key is kept in a locked file on this computer. After you store it, only its last four characters are ever shown, so you can tell which one it is. It is never written into the agents' instructions.</li>
          <li>Only the tester that tries the real thing is handed it, to start the product with. The harness takes it out of everything that tester writes.</li>
          <li>That tester could still read it, and what an agent reads goes to the company whose AI model it uses. So store a key made for testing, with a low spending limit, where the service lets you.</li>
        </ul>
        {(real?.keys ?? []).map((k) => <KeyRow key={k.name} project={project} name={k.name} what={k.what} how={k.how} status={keys?.keys.find((s) => s.name === k.name)} onStored={(v) => { setKeys(v); onChanged(); }} />)}
        {count === 0 && <p className="muted small">The team has not asked for any key.</p>}
        <div className="side-answer real-newkey">
          <input value={newKey} onChange={(e) => setNewKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} placeholder="Another key's name, for example MAPS_API_KEY" aria-label="Name of another key" />
          <span className="muted small">Type the name the product reads it from, then store the value in the field that appears.</span>
        </div>
        {newKey.length >= 2 && !(real?.keys ?? []).some((k) => k.name === newKey) && <KeyRow project={project} name={newKey} onStored={(v) => { setKeys(v); setNewKey(''); onChanged(); }} />}
        {keys && keys.leaks.length > 0 && (
          <div className="banner warn small">
            <strong>An agent wrote a key into a file, and the harness took it out before saving.</strong>
            <ul>{keys.leaks.slice(-4).map((l) => <li key={`${l.at}${l.file}`}>{l.name} in <code>{l.file}</code>, {day(l.at)} {time(l.at)}</li>)}</ul>
            The key never reached the project's saved history. To be safe, make a new one at the service and store it here.
          </div>
        )}

        <Pictures project={project} visit={real?.look} words="Pictures from the look before building" />
        <Pictures project={project} visit={real?.live} words="Pictures from the check of the finished product" />
        {real?.live?.findings && real.live.findings.length > 0 && (
          <div className="banner warn">
            <strong>What does not work on the real thing</strong>
            <ul>{real.live.findings.map((f) => <li key={f.title}><span className={`pill sev-${f.severity}`}>{f.severity}</span> {f.title}{f.detail && <span className="muted small real-detail">{f.detail}</span>}</li>)}</ul>
            {project.spec && <button type="button" className="btn" onClick={() => run(() => api.addRequest(project.id, 'fault', `The finished product does not work on the real thing. A tester tried it on ${day(real.live!.at)} and found:\n\n${real.live!.findings!.map((f) => `- (${f.severity}) ${f.title}${f.detail ? `: ${f.detail}` : ''}`).join('\n')}`))}>Ask the team to fix these</button>}
          </div>
        )}
        {(project.approvals ?? []).filter((a) => a.status !== 'pending').length > 0 && (
          <details className="small">
            <summary>Permissions agents asked you for ({(project.approvals ?? []).filter((a) => a.status !== 'pending').length})</summary>
            <ul className="answered">{[...(project.approvals ?? [])].filter((a) => a.status !== 'pending').reverse().slice(0, 20).map((a) => <Answered key={a.id} a={a} />)}</ul>
          </details>
        )}
      </details>
    </section>
  );
}

// ---------- on every proof: the real thing, or a copy ----------

/** Under each proof: was this example shown on the real thing, or only on a copy the team wrote? */
export function RealProof({ project, exampleId }: { project: Pick<Project, 'real'>; exampleId: string }) {
  if (!project.real?.listed && !project.real?.places.length) return null; // nobody has listed what is outside, so nothing can be said
  const proof = proofOf(project, exampleId);
  const names = proof.places.map((p) => p.name).join(' and ');
  if (proof.verdict === 'none') return <span className="proof-real muted small"><span className="pill off">nothing outside involved</span> By the team's list, this example needs nothing outside this computer. Its test ran the product itself.</span>;
  if (proof.verdict === 'real') return <span className="proof-real small"><span className="pill ok">also on the real thing</span> Tried on the real {names} on {day(proof.live[0]!.at)}: it worked.</span>;
  if (proof.verdict === 'failed') return <span className="proof-real small"><span className="pill bad">fails on the real thing</span> Tried on the real {names} on {day(proof.live[0]!.at)}: it did not work. {proof.live.find((l) => l.result === 'failed')?.note}</span>;
  const tried = proof.live.find((l) => l.result === 'not_tried');
  return <span className="proof-real small"><span className="pill warn">on a copy only</span> This example depends on {names}. The test ran against a copy of it that the team wrote. {tried ? `On the real one it could not be tried: ${tried.note ?? 'no reason was given'}` : 'It has not been shown on the real one.'}</span>;
}
