import { useMemo, useState } from 'react';
import { ROLE_INFO } from '../shared/pipeline.ts';
import type { Run, Ticket } from '../shared/types.ts';
import { buildTimeline, duration, planShape, ticketSteps } from '../shared/views.ts';

/** The six steps every ticket goes through, as a strip of small segments. */
export function StepStrip({ ticket, runs, asking }: { ticket: Ticket; runs: Run[]; asking?: boolean }) {
  const steps = ticketSteps(ticket, runs, asking);
  const now = steps.find((s) => s.state === 'current') ?? steps.find((s) => s.state === 'failed');
  return (
    <div className="steps">
      <div className="step-strip" role="img" aria-label={steps.map((s) => `${s.label}: ${s.state}`).join(', ')}>
        {steps.map((s) => <span key={s.id} className={`seg-step ${s.state}`} title={`${s.label}: ${s.state === 'skipped' ? 'not needed' : s.state}. ${s.note}`} />)}
      </div>
      <div className="step-labels">
        {steps.map((s) => <span key={s.id} className={s.state}>{s.label}</span>)}
      </div>
      {now && <div className={`step-now ${now.state}`}>{now.state === 'failed' ? `Stuck at: ${now.label.toLowerCase()}.` : `Now: ${now.doing}.`} <span className="muted">{now.note}</span></div>}
    </div>
  );
}

/**
 * How the plan hangs together: which tickets must wait for which, and which
 * could be built at the same time. Columns are steps in order, not dates.
 */
export function PlanView({ tickets, parallelAgents }: { tickets: Ticket[]; parallelAgents?: number }) {
  const [focus, setFocus] = useState<string>();
  const features = useMemo(() => tickets.filter((t) => t.kind !== 'refactor'), [tickets]);
  const shape = useMemo(() => planShape(features), [features]);
  if (features.length === 0) return <p className="muted">The plan appears here once the work has been cut into tickets.</p>;

  // What the hovered ticket waits for, and what waits for it, all the way along.
  const related = new Set<string>();
  if (focus) {
    const up = (id: string) => { for (const d of features.find((t) => t.id === id)?.dependsOn ?? []) if (!related.has(d)) { related.add(d); up(d); } };
    const down = (id: string) => { for (const t of features) if (t.dependsOn.includes(id) && !related.has(t.id)) { related.add(t.id); down(t.id); } };
    related.add(focus);
    up(focus);
    down(focus);
  }
  const chainShare = shape.longestChain.length / features.length;

  return (
    <div className="plan">
      <div className="plan-facts">
        <div><strong>{features.length}</strong><span>tickets</span></div>
        <div><strong>{shape.levels.length}</strong><span>steps in order</span></div>
        <div><strong>{shape.widest}</strong><span>at most side by side</span></div>
        <div><strong>{shape.longestChain.length}</strong><span>longest chain</span></div>
      </div>
      <ul className="plan-notes">
        {shape.widest <= 1 && features.length > 2 && <li className="warn">Every ticket waits for the one before it. Several agents at once would not make this plan faster.</li>}
        {shape.widest > 1 && chainShare > 0.7 && <li className="warn">{shape.longestChain.length} of the {features.length} tickets form one chain ({shape.longestChain[0]} to {shape.longestChain.at(-1)}), so most of the work has to happen one ticket after another.</li>}
        {shape.widest > 1 && parallelAgents !== undefined && parallelAgents < shape.widest && <li>Up to {shape.widest} tickets could be built at the same time; the harness is set to {parallelAgents} agent{parallelAgents === 1 ? '' : 's'} at a time.</li>}
        {shape.withoutExamples.length > 0 && <li className="warn">{shape.withoutExamples.length} ticket(s) have no examples ({shape.withoutExamples.join(', ')}), so they get no acceptance tests and rest on unit tests and review alone.</li>}
        {shape.sensitive.length > 0 && <li>{shape.sensitive.length} ticket(s) are marked sensitive ({shape.sensitive.join(', ')}); each will stop for your approval at every autonomy level.</li>}
        {shape.sharedFiles.length > 0 && <li>Some tickets in the same step may touch the same files, so they will be built one after another: {shape.sharedFiles.map(([a, b]) => `${a} and ${b}`).join('; ')}.</li>}
        {shape.problems.map((p) => <li key={p} className="bad">{p}</li>)}
      </ul>
      <div className="plan-grid" onMouseLeave={() => setFocus(undefined)}>
        {shape.levels.map((level, i) => (
          <div key={i} className="plan-col">
            <div className="plan-col-head">Step {i + 1}{level.length > 1 ? ` · ${level.length} tickets` : ''}</div>
            {level.map((t) => (
              <div key={t.id} className={`plan-card ${t.status} ${focus ? (related.has(t.id) ? 'related' : 'dim') : ''} ${focus === t.id ? 'focus' : ''}`} onMouseEnter={() => setFocus(t.id)} onFocus={() => setFocus(t.id)} tabIndex={0}>
                <div className="plan-card-top"><strong>{t.id}</strong><span className="pill off">{t.discipline}</span>{t.sensitive && <span className="pill sev-medium">sensitive</span>}</div>
                <div className="plan-card-title">{t.title}</div>
                <div className="muted small">{t.dependsOn.length ? `after ${t.dependsOn.join(', ')}` : 'can start first'} · {t.examples.length ? `${t.examples.length} example${t.examples.length === 1 ? '' : 's'}` : 'no examples'}</div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <p className="muted small">Columns are order, not time: a ticket sits one column after the last ticket it waits for. Point at a ticket to see everything it waits for and everything that waits for it.</p>
    </div>
  );
}

const GROUP_COLOR: Record<string, string> = { Define: '#3b6fd4', Build: '#30a46c', Test: '#8e6ff7', Secure: '#d97a00', Document: '#0f9aa8' };

/** What actually ran, and when: one row per ticket, one bar per agent run, taken from recorded start and end times. */
export function TimelineView({ runs }: { runs: Run[] }) {
  const [now] = useState(Date.now());
  const t = useMemo(() => buildTimeline(runs, now), [runs, now]);
  if (t.rows.length === 0) return <p className="muted">The timeline appears once agents have run.</p>;
  const longest = t.rows.flatMap((r) => r.bars).sort((a, b) => b.seconds - a.seconds)[0];
  return (
    <div className="timeline">
      <div className="plan-facts">
        <div><strong>{duration(t.activeSeconds)}</strong><span>with an agent working</span></div>
        <div><strong>{duration(t.agentSeconds)}</strong><span>agent time in total</span></div>
        <div><strong>{duration(t.elapsedSeconds)}</strong><span>start to now, with waiting</span></div>
        <div><strong>{(t.agentSeconds / Math.max(1, t.activeSeconds)).toFixed(1)}×</strong><span>agents side by side, on average</span></div>
      </div>
      <div className="tl-legend">
        {Object.entries(GROUP_COLOR).map(([g, c]) => <span key={g}><i style={{ background: c }} />{g}</span>)}
        <span><i className="tl-failed" />ended in an error</span>
        {t.breaks.length > 0 && <span><i className="tl-break" />a pause with nothing running, shortened</span>}
      </div>
      <div className="tl-rows">
        {t.rows.map((row) => (
          <div key={row.label} className="tl-row">
            <div className="tl-label" title={row.label}>{row.label}<span className="muted small"> {duration(row.seconds)}</span></div>
            <div className="tl-track">
              {t.breaks.map((b, i) => <span key={i} className="tl-cut" style={{ left: `${b.x * 100}%` }} title={`Nothing ran for ${duration(b.seconds)}`} />)}
              {row.bars.map((b) => (
                <span
                  key={b.run.id}
                  className={`tl-bar ${b.run.status}`}
                  style={{ left: `${b.x * 100}%`, width: `${b.w * 100}%`, background: GROUP_COLOR[ROLE_INFO[b.run.role]?.group ?? ''] ?? '#667085' }}
                  title={`${ROLE_INFO[b.run.role]?.title ?? b.run.role}${b.run.label ? ` (${b.run.label})` : ''}: ${b.run.task.replace(/_/g, ' ')}\n${duration(b.seconds)} · ${new Date(b.run.startedAt).toLocaleTimeString()}${b.run.status === 'error' ? `\nEnded in an error: ${b.run.note ?? ''}` : b.run.status === 'running' ? '\nStill running' : ''}`}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="muted small">
        Bars are real start and end times of agent runs; point at one for details. Time the harness spent running checks is not drawn, so a gap inside a ticket's row is usually
        checks running.{longest ? ` Longest single run: ${ROLE_INFO[longest.run.role]?.title ?? longest.run.role}${longest.run.ticketId ? ` on ${longest.run.ticketId}` : ''}, ${duration(longest.seconds)}.` : ''}
      </p>
    </div>
  );
}
