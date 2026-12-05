import type { Example, Project, Ticket } from '../shared/types.ts';
import { RealProof } from './Real.tsx';

/**
 * For each thing a ticket had to make true: what was required, which check
 * showed it, and on which exact version. Three boxes a person can read left to
 * right, so "is it really done?" is answered without opening a log. Under each
 * row: whether it was shown on the real thing, or only on a copy the team made.
 */
export function ProofCard({ ticket, examples, real }: { ticket: Ticket; examples: Example[]; real?: Project['real'] }) {
  const mine = examples.filter((e) => ticket.examples.includes(e.id));
  if (mine.length === 0) return null;
  const ev = ticket.evidence;
  const acceptance = ticket.checks?.find((c) => c.name === 'acceptance');
  return (
    <div className="proofs">
      <p className="muted small">The proof, example by example. Read each row from left to right.</p>
      {mine.map((e) => {
        const r = ticket.exampleResults?.[e.id];
        const state = r?.state ?? 'not_seen';
        return (
          <div key={e.id} className="proof-group">
          <div className={`proof ${state}`}>
            <div className="proof-step">
              <span className="proof-k">1. What was required</span>
              <strong>{e.id} {e.title}</strong>
              <span>Given {e.given}. When {e.when}. Then {e.then}.</span>
            </div>
            <span className="proof-arrow" aria-hidden="true">→</span>
            <div className="proof-step">
              <span className="proof-k">2. The check that tried it</span>
              {state === 'passed' && <><strong className="ok-text">A test ran it and passed</strong>{r?.line && <code>{r.line}</code>}</>}
              {state === 'failed' && <><strong className="bad-text">A test ran it and failed</strong>{r?.line && <code>{r.line}</code>}</>}
              {state === 'not_seen' && <><strong>{ticket.status === 'done' ? 'No test named this example' : 'Not checked yet'}</strong><span className="muted small">{ticket.status === 'done' ? 'The checks passed, but no line of test output carried this example\'s id, so there is no direct proof for it.' : 'The proof appears here once the ticket\'s checks have run.'}</span></>}
              <span className="muted small">Written by the QA engineer before the code existed; the developer cannot change it.</span>
            </div>
            <span className="proof-arrow" aria-hidden="true">→</span>
            <div className="proof-step">
              <span className="proof-k">3. The exact version checked</span>
              {ev ? (
                <>
                  <strong>Version <code>{ev.candidateSha.slice(0, 8)}</code></strong>
                  <span>Checked {new Date(ev.verifiedAt).toLocaleString()} on a clean copy, by the harness itself.</span>
                  <span className="muted small">Built on top of <code>{ev.baseSha.slice(0, 8)}</code>.</span>
                </>
              ) : acceptance?.sha ? (
                <><strong>Version <code>{acceptance.sha.slice(0, 8)}</code></strong><span className="muted small">The latest run of the checks. Not yet accepted.</span></>
              ) : (
                <><strong>Nothing checked yet</strong><span className="muted small">A version is named here once the checks have run.</span></>
              )}
            </div>
          </div>
          <RealProof project={{ real }} exampleId={e.id} />
          </div>
        );
      })}
    </div>
  );
}
