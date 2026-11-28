import { useCallback, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AUTONOMY_INFO, ROLE_INFO, STAGE_INFO } from '../shared/pipeline.ts';
import { AUTONOMY_LEVELS, STAGES, type Autonomy, type Example, type Project, type Run, type Ticket, type TicketStatus } from '../shared/types.ts';
import { api, onServerEvent, type ProjectDetail } from './api.ts';
import { STATUS_LABEL, TICKET_LABEL } from './labels.ts';
import { ProgressView } from './ProgressView.tsx';

export function ProjectView({ id }: { id: string }) {
  const [detail, setDetail] = useState<ProjectDetail>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'progress' | 'documents' | 'tickets' | 'activity'>('progress');

  const load = useCallback(() => {
    api.project(id).then(setDetail).catch((e: Error) => setError(e.message));
  }, [id]);

  useEffect(() => {
    load();
    return onServerEvent((e) => e.type === 'project' && e.projectId === id && load());
  }, [id, load]);

  if (error) return <div className="page"><div className="banner error">{error}</div></div>;
  if (!detail) return <div className="page muted">Loading…</div>;
  const { project, docs } = detail;

  const act = (fn: () => Promise<unknown>) => fn().then(load).catch((e: Error) => alert(e.message));

  return (
    <div className="page">
      <header className="project-head">
        <div>
          <h1>{project.name}{project.demo && <span className="pill off">demo</span>}{project.spec && <span className="pill ok" title="The approved examples are frozen. Agents cannot change them.">spec v{project.spec.version} frozen</span>}</h1>
          <p className="muted small">Folder: <code>{project.workspace}</code></p>
        </div>
        <label className="field inline">
          <span>Autonomy</span>
          <select value={project.autonomy} title={AUTONOMY_INFO[project.autonomy].plain} onChange={(e) => act(() => api.setAutonomy(id, e.target.value as Autonomy))}>
            {AUTONOMY_LEVELS.map((a) => <option key={a} value={a}>{AUTONOMY_INFO[a].title}</option>)}
          </select>
        </label>
      </header>

      <Stepper project={project} />

      <section className={`card now ${project.status}`}>
        <div className="now-head">
          <span className={`pill status ${project.status}`}>{STATUS_LABEL[project.status]}</span>
          <span className="muted">{STAGE_INFO[project.stage].plain}</span>
        </div>
        {(project.status === 'running' || project.status === 'idle') && <Working project={project} />}
        {project.status === 'awaiting_answers' && <Interview key={project.questions.length} project={project} onSubmit={(answers, finish) => act(() => api.answers(id, answers, finish))} />}
        {project.status === 'awaiting_approval' && project.gate && <GatePanel key={`${project.gate.stage}${project.gate.ticketId ?? ''}${project.runs.length}`} project={project} onDecide={(d, f) => act(() => api.gate(id, d, f))} />}
        {project.status === 'failed' && (
          <div>
            <h3>The team is blocked</h3>
            <pre className="log short">{project.error}</pre>
            <p className="muted">Retrying continues from the last saved point: work that already finished is checked, not redone. If it keeps failing, open the Activity tab and read the last run's log.</p>
            <button className="btn primary" onClick={() => act(() => api.retry(id))}>Retry from here</button>
          </div>
        )}
        {project.status === 'done' && (
          <div>
            <h3>Finished</h3>
            <p>All tickets are merged into the <code>main</code> branch in the project folder. {project.security && `Security verdict: ${project.security.verdict}.`}</p>
          </div>
        )}
      </section>

      <div className="tabs">
        {(['progress', 'documents', 'tickets', 'activity'] as const).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'progress' ? 'Progress' : t === 'documents' ? `Documents (${docs.length})` : t === 'tickets' ? `Tickets (${project.tickets.length})` : `Activity (${project.runs.length})`}
          </button>
        ))}
      </div>
      {tab === 'progress' && <ProgressView project={project} />}
      {tab === 'documents' && <Documents id={id} docs={docs} />}
      {tab === 'tickets' && <Tickets tickets={project.tickets} examples={project.examples} />}
      {tab === 'activity' && <Activity id={id} runs={project.runs} />}
    </div>
  );
}

function Stepper({ project }: { project: Project }) {
  const current = STAGES.indexOf(project.stage);
  return (
    <ol className="stepper">
      {STAGES.map((s, i) => {
        const state = project.status === 'done' || i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={s} className={state} title={STAGE_INFO[s].plain}>
            <span className="step-num">{state === 'done' ? '✓' : i + 1}</span>
            <span className="step-title">{STAGE_INFO[s].title}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Working({ project }: { project: Project }) {
  const run = [...project.runs].reverse().find((r) => r.status === 'running');
  if (!run) return <p className="muted"><span className="spinner" /> Running checks or preparing the next step…</p>;
  return (
    <div>
      <p>
        <span className="spinner" /> <strong>{ROLE_INFO[run.role].title}</strong> is working ({run.agent}{run.model ? `, ${run.model}` : ''})
        {run.ticketId && <> on ticket <strong>{run.ticketId}</strong></>}. This can take several minutes.
      </p>
      <LogView id={project.id} runId={run.id} live />
    </div>
  );
}

function Interview({ project, onSubmit }: { project: Project; onSubmit: (answers: Record<string, string>, finish: boolean) => void }) {
  const pending = project.questions.filter((q) => q.answer === undefined);
  const earlier = project.questions.filter((q) => q.answer !== undefined);
  const round = pending[0]?.round ?? 1;
  const atSpec = pending[0]?.stage === 'spec';
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(pending.map((q) => [q.id, q.recommended ?? ''])));
  const set = (qid: string, value: string) => setAnswers((a) => ({ ...a, [qid]: value }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(answers, false); }}>
      <h3>{atSpec ? 'Decisions the specification needs from you' : 'The analyst has questions'} <span className="pill off">round {round}</span></h3>
      <p className="muted">
        {atSpec
          ? 'Three agents looked at your brief from different angles and found points that could be read more than one way. These are your decisions, not theirs.'
          : round === 1
            ? 'Answer in your own words. The suggested answer is pre-filled where the analyst had a recommendation; change it freely.'
            : 'These follow from your earlier answers.'}{' '}
        The questions continue in rounds until nothing is left to assume.
      </p>
      {earlier.length > 0 && (
        <details className="artifact">
          <summary>Your {earlier.length} earlier answers</summary>
          <div className="doc"><ul>{earlier.map((q) => <li key={q.id}><strong>{q.question}</strong><br />{q.answer}</li>)}</ul></div>
        </details>
      )}
      {pending.map((q, i) => (
        <div key={q.id} className="question">
          <label htmlFor={q.id}><strong>{i + 1}. {q.question}</strong></label>
          {q.why && <p className="muted small">Why it matters: {q.why}</p>}
          {q.options && q.options.length > 0 && (
            <div className="chips">
              {q.options.map((o) => (
                <button type="button" key={o} className={`chip ${answers[q.id] === o ? 'selected' : ''}`} onClick={() => set(q.id, o)}>
                  {o}{o === q.recommended ? ' (recommended)' : ''}
                </button>
              ))}
            </div>
          )}
          <textarea id={q.id} rows={2} value={answers[q.id] ?? ''} onChange={(e) => set(q.id, e.target.value)} placeholder="Your answer" />
        </div>
      ))}
      <div className="actions">
        <button className="btn primary">Send answers</button>
        <button type="button" className="btn" title="The team stops asking. Anything still unsettled is written down as an assumption for you to review." onClick={() => onSubmit(answers, true)}>Send answers and stop asking</button>
      </div>
    </form>
  );
}

function GatePanel({ project, onDecide }: { project: Project; onDecide: (decision: 'approve' | 'changes', feedback: string) => void }) {
  const gate = project.gate!;
  const [feedback, setFeedback] = useState('');
  const [asking, setAsking] = useState(false);
  const ticket = gate.ticketId ? project.tickets.find((t) => t.id === gate.ticketId) : undefined;
  return (
    <div>
      <h3>{gate.title}</h3>
      {gate.reasons && gate.reasons.length > 0 && (
        <div className="banner warn">
          <strong>This always needs you, at any autonomy level:</strong>
          <ul>{gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      <Markdown remarkPlugins={[remarkGfm]}>{gate.summary}</Markdown>
      {ticket && <TicketDetail ticket={ticket} examples={project.examples} />}
      {gate.stage === 'verify' && project.verification && (
        <div>
          <table className="table">
            <thead><tr><th>Tester</th><th>What they actually did</th><th>Summary</th></tr></thead>
            <tbody>
              {project.verification.coverage.map((c) => (
                <tr key={c.tester}><td><strong>{c.tester}</strong></td><td>{c.applicable ? (c.exercised || <span className="muted">not stated</span>) : <span className="muted">not applicable to this product</span>}</td><td>{c.summary}</td></tr>
              ))}
            </tbody>
          </table>
          <ul className="findings">
            {project.verification.findings.map((f, i) => (
              <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> <strong>{f.source}</strong> ({f.area}): {f.title} {f.detail && <span className="muted">— {f.detail}</span>}</li>
            ))}
          </ul>
        </div>
      )}
      {gate.stage === 'document' && project.documentation && project.documentation.findings.length > 0 && (
        <ul className="findings">
          {project.documentation.findings.map((f, i) => (
            <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> {f.title} {f.detail && <span className="muted">— {f.detail}</span>}</li>
          ))}
        </ul>
      )}
      {gate.stage === 'security' && project.security && project.security.findings.length > 0 && (
        <ul className="findings">
          {project.security.findings.map((f, i) => (
            <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> <span className="muted small">{f.source === 'pentest' ? 'penetration test' : f.source === 'scanner' ? 'scanner' : 'audit'}</span> {f.title} {f.file && <code>{f.file}</code>} {f.recommendation && <span className="muted">— {f.recommendation}</span>}</li>
          ))}
        </ul>
      )}
      {gate.artifacts.map((path) => <ArtifactView key={path} id={project.id} path={path} />)}
      {asking && (
        <label className="field">
          <span>{gate.escalation ? 'How should the team proceed instead?' : 'What should change?'}</span>
          <textarea rows={3} autoFocus value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={gate.escalation ? 'For example: keep the specification as it is and handle that case with an error.' : 'Describe it in plain words. The team will redo this step with your feedback.'} />
        </label>
      )}
      <div className="actions">
        {!asking && <button className="btn primary" onClick={() => onDecide('approve', '')}>{gate.escalation ? 'Approve the request' : 'Approve and continue'}</button>}
        {!asking && <button className="btn" onClick={() => setAsking(true)}>{gate.escalation ? 'Decline' : 'Request changes'}</button>}
        {asking && <button className="btn primary" disabled={!feedback.trim()} onClick={() => onDecide('changes', feedback)}>{gate.escalation ? 'Decline with this answer' : 'Send feedback'}</button>}
        {asking && <button className="btn" onClick={() => setAsking(false)}>Cancel</button>}
      </div>
    </div>
  );
}

function ArtifactView({ id, path }: { id: string; path: string }) {
  const [content, setContent] = useState<string>();
  useEffect(() => {
    api.artifact(id, path).then((a) => setContent(a.content)).catch(() => setContent('*This file could not be loaded.*'));
  }, [id, path]);
  return (
    <details className="artifact" open>
      <summary><code>{path}</code></summary>
      <div className="doc">
        {content === undefined ? <span className="muted">Loading…</span> : path.endsWith('.md') ? <Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown> : <pre>{content}</pre>}
      </div>
    </details>
  );
}

function Documents({ id, docs }: { id: string; docs: string[] }) {
  const [open, setOpen] = useState<string>();
  const selected = open && docs.includes(open) ? open : docs[0];
  if (docs.length === 0) return <p className="muted">Documents appear here as the team writes them.</p>;
  return (
    <div className="split">
      <ul className="doc-list">
        {docs.map((d) => <li key={d}><button className={d === selected ? 'active' : ''} onClick={() => setOpen(d)}>{d.replace(/^docs\//, '')}</button></li>)}
      </ul>
      {selected && <ArtifactView key={selected} id={id} path={selected} />}
    </div>
  );
}

const COLUMNS: TicketStatus[] = ['todo', 'in_progress', 'awaiting_approval', 'done', 'blocked'];

function Tickets({ tickets, examples }: { tickets: Ticket[]; examples: Example[] }) {
  if (tickets.length === 0) return <p className="muted">Tickets appear here after the planning stage.</p>;
  return (
    <div className="board">
      {COLUMNS.filter((c) => c !== 'blocked' || tickets.some((t) => t.status === 'blocked')).map((col) => (
        <div key={col} className="column">
          <h4>{TICKET_LABEL[col]} <span className="muted">{tickets.filter((t) => t.status === col).length}</span></h4>
          {tickets.filter((t) => t.status === col).map((t) => (
            <details key={t.id} className="ticket">
              <summary><strong>{t.id}</strong> {t.title} <span className="pill off">{t.discipline}</span>{t.sensitive && <span className="pill sev-medium">sensitive</span>}</summary>
              <TicketDetail ticket={t} examples={examples} />
            </details>
          ))}
        </div>
      ))}
    </div>
  );
}

function TicketDetail({ ticket, examples }: { ticket: Ticket; examples: Example[] }) {
  const mine = examples.filter((e) => ticket.examples.includes(e.id));
  return (
    <div className="ticket-detail">
      <p>{ticket.description}</p>
      {(ticket.warnings ?? []).map((w) => <div key={w} className="banner warn">{w}</div>)}
      {mine.length > 0 && (
        <ul>
          {mine.map((e) => {
            const ev = ticket.exampleResults?.[e.id];
            return (
              <li key={e.id}>
                <strong>{e.id}</strong> {e.title}: given {e.given}, when {e.when}, then {e.then}.{' '}
                {ev && <span className={`pill ${ev.state === 'passed' ? 'ok' : ev.state === 'failed' ? 'bad' : 'off'}`} title={ev.line ?? 'No line in the acceptance test output named this example.'}>{ev.state === 'passed' ? 'test passed' : ev.state === 'failed' ? 'test failed' : 'no test line seen'}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {ticket.allowedPaths.length > 0 && <p className="muted small">May change: {ticket.allowedPaths.map((p) => <code key={p}>{p}</code>)}</p>}
      {ticket.dependsOn.length > 0 && <p className="muted small">Depends on: {ticket.dependsOn.join(', ')}</p>}
      {ticket.checks && (
        <p>{ticket.checks.map((c) => <span key={c.name} className={`pill ${c.ok ? 'ok' : 'bad'}`} title={c.command}>{c.name}: {c.ok ? 'passed' : 'failed'}</span>)}</p>
      )}
      {ticket.review && (
        <div>
          <p><span className={`pill ${ticket.review.verdict === 'approve' ? 'ok' : 'bad'}`}>review: {ticket.review.verdict}</span> {ticket.review.summary}</p>
          {ticket.review.findings.length > 0 && <ul className="findings">{ticket.review.findings.map((f, i) => <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> {f.file && <code>{f.file}</code>} {f.summary}</li>)}</ul>}
        </div>
      )}
      <p className="muted small">
        Attempts: {ticket.attempts}
        {ticket.evidence && <> · checks passed on a clean copy of commit <code>{ticket.evidence.candidateSha.slice(0, 8)}</code>, built on <code>{ticket.evidence.baseSha.slice(0, 8)}</code></>}
      </p>
    </div>
  );
}

function Activity({ id, runs }: { id: string; runs: Run[] }) {
  const [open, setOpen] = useState<string>();
  if (runs.length === 0) return <p className="muted">Every agent run is listed here with its full log.</p>;
  return (
    <table className="table">
      <thead><tr><th>When</th><th>Role</th><th>Task</th><th>Agent</th><th>Time</th><th>Tokens</th><th>Result</th><th /></tr></thead>
      <tbody>
        {[...runs].reverse().map((r) => (
          <FragmentRow key={r.id} run={r} id={id} open={open === r.id} toggle={() => setOpen(open === r.id ? undefined : r.id)} />
        ))}
      </tbody>
    </table>
  );
}

function FragmentRow({ run, id, open, toggle }: { run: Run; id: string; open: boolean; toggle: () => void }) {
  return (
    <>
      <tr>
        <td>{new Date(run.startedAt).toLocaleTimeString()}</td>
        <td>{ROLE_INFO[run.role].title}</td>
        <td>{run.task}{run.ticketId ? ` (${run.ticketId})` : ''}</td>
        <td>{run.agent}{run.profile ? ` (${run.profile})` : ''}{run.model ? ` · ${run.model}` : ''}</td>
        <td>{run.endedAt ? `${Math.round((new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s` : '…'}</td>
        <td>{run.usage ? `${((run.usage.inputTokens ?? 0) + (run.usage.outputTokens ?? 0)).toLocaleString()}` : <span className="muted">n/a</span>}</td>
        <td><span className={`pill ${run.status === 'ok' ? 'ok' : run.status === 'error' ? 'bad' : 'off'}`}>{run.status}</span> {run.note && <span className="muted small">{run.note}</span>}</td>
        <td><button className="btn small" onClick={toggle}>{open ? 'Hide log' : 'Log'}</button></td>
      </tr>
      {open && <tr><td colSpan={8}><LogView id={id} runId={run.id} live={run.status === 'running'} /></td></tr>}
    </>
  );
}

function LogView({ id, runId, live }: { id: string; runId: string; live: boolean }) {
  const [log, setLog] = useState('');
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let cancelled = false;
    api.runLog(id, runId).then((r) => !cancelled && setLog(r.log)).catch(() => {});
    const off = live ? onServerEvent((e) => e.type === 'log' && e.runId === runId && setLog((l) => (l + e.chunk).slice(-200_000))) : () => {};
    return () => { cancelled = true; off(); };
  }, [id, runId, live]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log]);
  return <pre className="log" ref={ref}>{log || 'No output yet.'}</pre>;
}
