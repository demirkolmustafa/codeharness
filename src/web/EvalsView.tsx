import { useCallback, useEffect, useState } from 'react';
import { api, onServerEvent, type EvalCaseView } from './api.ts';

export function EvalsView() {
  const [data, setData] = useState<{ cases: EvalCaseView[]; job: { caseId: string; done: number; total: number } | null }>();
  const [error, setError] = useState('');
  const load = useCallback(() => { api.evals().then(setData).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    load();
    return onServerEvent((e) => (e.type === 'evals' || e.type === 'project') && load());
  }, [load]);

  const run = (id: string) => api.runEval(id, 3).then(load).catch((e: Error) => setError(e.message));

  return (
    <div className="page">
      <h1>Evals</h1>
      <p className="lead">
        Your own finished tickets, kept as repeatable tests of the developer agents. Run them again after changing a model, an account or the playbook to see whether the change
        helped, on your kind of work.
      </p>
      <div className="card">
        <h3>How to read this</h3>
        <p className="muted">
          Each case starts from the exact commit a ticket started from, with its acceptance tests already in place. A run is one attempt with no repairs, in a clean copy, judged by the
          project's own checks. Results are grouped by what was used: tool, model, account, voice and a fingerprint of the instructions, which changes when you edit the playbook. Run a
          case several times per setup: a single run tells you little, because the same model does not always produce the same result.
        </p>
      </div>
      {error && <div className="banner error">{error}</div>}
      {data && data.cases.length === 0 && <p className="muted">No cases yet. One is saved each time a ticket with examples is merged.</p>}
      {data?.cases.map((c) => {
        const running = data.job?.caseId === c.id ? data.job : undefined;
        return (
          <section key={c.id} className="card">
            <div className="project-head">
              <div>
                <h3>{c.name}{c.demo && <span className="pill off">demo</span>}</h3>
                <p className="muted small">{c.ticket.discipline} developer · {c.ticket.examples.length} example(s) to satisfy · saved {new Date(c.createdAt).toLocaleDateString()}</p>
              </div>
              <button className="btn" disabled={!!data.job} onClick={() => run(c.id)}>{running ? `Running ${running.done + 1} of ${running.total}…` : 'Run 3 times with current settings'}</button>
            </div>
            {c.summaries.length === 0 ? <p className="muted small">Not run yet.</p> : (
              <table className="table">
                <thead><tr><th>Setup</th><th>Passed</th><th>Typical time</th><th>Tokens</th><th>Asked for help</th></tr></thead>
                <tbody>
                  {c.summaries.map((s) => (
                    <tr key={s.config}>
                      <td>{s.config}</td>
                      <td><span className={`pill ${s.passed === s.runs ? 'ok' : s.passed === 0 ? 'bad' : 'sev-medium'}`}>{s.passed} of {s.runs}</span></td>
                      <td>{s.medianSeconds >= 60 ? `${Math.round(s.medianSeconds / 60)} min` : `${s.medianSeconds}s`}</td>
                      <td>{s.averageTokens ? s.averageTokens.toLocaleString() : <span className="muted">n/a</span>}</td>
                      <td>{s.askedForHelp}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
