import type { ReactNode } from 'react';
import { STAGE_INFO } from '../shared/pipeline.ts';
import type { Project } from '../shared/types.ts';

const ACTION_WORDS: Record<string, string> = { retry: 'Do this', rewrite_tests: 'Do this', spec_change: 'Do this', approve: 'Do this', decline: 'Do this' };

/**
 * Shown in place of an error log when the team is blocked: what stopped, where,
 * why, and the choices, each as a card with a button. The raw output is still
 * there, folded away, for anyone who wants it.
 */
export function BlockedPanel({ project, onAct, onRetry, onExplain, busy, children }: { project: Project; onAct: (messageId: string, option: number) => void; onRetry: () => void; onExplain: () => void; busy: boolean; children: ReactNode }) {
  const b = project.blocked;
  const message = b?.messageId ? project.advisor?.find((m) => m.id === b.messageId) : undefined;
  const options = message?.options ?? [];
  const ticket = b?.ticketId ? project.tickets.find((t) => t.id === b.ticketId) : undefined;
  const acted = message?.chosen !== undefined;
  // What the harness recorded, in its own words, for a block that has no report: the first thing it said, without the log that follows.
  const recorded = (project.error ?? '').trim().split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ').slice(0, 500);
  const interrupted = b?.interrupted || /^The harness was stopped while this step was running/.test(recorded);

  if (interrupted) {
    return (
      <div className="blocked">
        <h3>The team was interrupted</h3>
        <p className="blocked-headline">The harness was restarted while the team was working on the stage "{STAGE_INFO[project.stage].title}".</p>
        <ul>
          <li>Nothing is wrong with your product.</li>
          <li>Work that had finished is kept. The step that was cut off is started again.</li>
          <li>The team does not start by itself after a restart, so that agents never run without you knowing.</li>
        </ul>
        <p><button type="button" className="btn primary" onClick={onRetry}>Continue from where it stopped</button></p>
        <details className="evidence tech-only"><summary>Technical details</summary><pre className="log short">{project.error}</pre></details>
      </div>
    );
  }


  return (
    <div className="blocked">
      <h3>The team is blocked</h3>
      <p className="blocked-headline">{b?.headline ?? (recorded || 'The work stopped and could not go on by itself.')}</p>

      {b && (
        <div className="blocked-where" role="img" aria-label={`Stopped at the stage ${STAGE_INFO[b.stage].title}${ticket ? `, on ticket ${ticket.id}` : ''}${b.check ? `, at the ${b.check} check` : ''}`}>
          <span className="where-step"><small>Stage</small>{STAGE_INFO[b.stage].title}</span>
          {ticket && <><span className="where-arrow" aria-hidden="true">›</span><span className="where-step"><small>Ticket</small>{ticket.id} {ticket.title}</span></>}
          {b.check && <><span className="where-arrow" aria-hidden="true">›</span><span className="where-step stop"><small>Stopped at</small>the {b.check} check</span></>}
          {!b.check && <><span className="where-arrow" aria-hidden="true">›</span><span className="where-step stop"><small>Stopped</small>here</span></>}
        </div>
      )}

      {b?.tried?.length ? <p className="banner warn small"><strong>The team already tried to get out of this by itself:</strong> {b.tried.map((t) => t.title).join('; ')}. It did not work, so it now needs you.</p> : null}

      {b?.status === 'thinking' && <p className="muted"><span className="spinner" /> Your advisor is reading the project to work out why, and what can be done. This usually takes a few minutes. The buttons below work once it has finished; it changes nothing meanwhile.</p>}

      {b?.status === 'ready' && (
        <>
          <h4>Why</h4>
          <p>{b.why}</p>
          {b.checked && b.checked.length > 0 && <p className="muted small">What your advisor looked at: {b.checked.join('; ')}.</p>}
          {b.unsure && <p className="muted small"><strong>Not sure of:</strong> {b.unsure}</p>}

          {options.length > 0 && <h4>What you can do</h4>}
          <div className="choices">
            {options.map((o, i) => (
              <div key={i} className={`choice-card ${o.recommended ? 'recommended' : ''} ${message?.chosen === i ? 'chosen' : ''}`}>
                <div className="choice-title">{o.title}{o.recommended && <span className="pill ok">recommended</span>}{message?.chosen === i && <span className="pill off">you chose this</span>}</div>
                <dl>
                  {(o.next || o.explanation) && <div><dt>What happens next</dt><dd>{o.next || o.explanation}</dd></div>}
                  {o.cost && <div><dt>What it costs</dt><dd>{o.cost}</dd></div>}
                  {o.risk && <div><dt>What could go wrong</dt><dd>{o.risk}</dd></div>}
                  {o.sure && <div><dt>How sure</dt><dd>{o.sure === 'checked' ? 'Your advisor checked this itself.' : 'Your advisor is reasoning from what it read; it did not verify this.'}</dd></div>}
                </dl>
                {o.action !== 'none' && !acted && <button type="button" className={`btn ${o.recommended ? 'primary' : ''}`} disabled={busy} onClick={() => onAct(message!.id, i)}>{ACTION_WORDS[o.action] ?? 'Do this'}</button>}
                {o.action === 'none' && <p className="muted small">This one is for you to do; there is no button for it.</p>}
              </div>
            ))}
          </div>
        </>
      )}

      {(!b || b.status === 'none') && (
        <div className="blocked-ask">
          {b && recorded && recorded !== b.headline && <p><strong>What the harness recorded:</strong> {recorded}</p>}
          <p className="muted">Your advisor has not explained this one yet. It can read the project and tell you, in plain words, why the team stopped and what your choices are. That takes a few minutes and one run of its model.</p>
          <p><button type="button" className="btn primary" onClick={onExplain}>Explain why, and what I can do</button></p>
        </div>
      )}

      <details className="evidence" open={!b || b.status === 'none'}>
        <summary>Other things you can do</summary>
        {children}
      </details>
      <details className="evidence tech-only">
        <summary>Technical details</summary>
        {b && b.failing.length > 0 && <><p className="muted small">The lines of output that name the failure:</p><ul className="blocked-lines">{b.failing.map((l) => <li key={l}><code>{l}</code></li>)}</ul></>}
        <pre className="log short">{project.error}</pre>
      </details>
    </div>
  );
}

/** A short note, while work goes on, that the team got itself out of a block. */
export function SelfRepairNote({ project }: { project: Project }) {
  const last = project.selfRepairs?.at(-1);
  if (!last || Date.now() - new Date(last.at).getTime() > 6 * 3600_000) return null;
  return (
    <p className="banner small">
      <strong>The team got stuck and is trying its advisor's recommendation by itself:</strong> {last.title}. {last.headline} You are only stopped if this does not work.
    </p>
  );
}
