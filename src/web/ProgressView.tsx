import { useMemo, useState } from 'react';
import { computeProgress, type Counts, type PackageProgress } from '../shared/progress.ts';
import type { Project } from '../shared/types.ts';
import { TICKET_LABEL } from './labels.ts';

const PACKAGE_LABEL: Record<PackageProgress['status'], string> = { completed: 'Completed', in_progress: 'In progress', blocked: 'Blocked', not_started: 'Not started' };

/** One bar, split into blocked / active / done; the rest stays empty. */
function Bar({ c }: { c: Counts }) {
  const pct = (n: number) => `${c.total ? (n / c.total) * 100 : 0}%`;
  return (
    <div className="pbar" role="img" aria-label={`${c.done} of ${c.total} done, ${c.active} in progress, ${c.blocked} blocked`}>
      <div className="seg blocked" style={{ width: pct(c.blocked) }} />
      <div className="seg active" style={{ width: pct(c.active) }} />
      <div className="seg done" style={{ width: pct(c.done) }} />
    </div>
  );
}

export function ProgressView({ project }: { project: Project }) {
  const p = useMemo(() => computeProgress(project), [project]);
  const [filter, setFilter] = useState<'all' | 'active' | 'blocked'>('all');
  const defsDone = p.definitions.filter((d) => d.done).length;
  const shown = p.packages.filter((k) => (filter === 'all' ? true : filter === 'active' ? k.status === 'in_progress' : k.blocked > 0));
  const minutes = Math.round(p.effort.seconds / 60);

  return (
    <div>
      <div className="stats">
        <div className="stat">
          <div className="stat-title">Definitions</div>
          <div className="stat-big">{Math.round((defsDone / p.definitions.length) * 100)}%</div>
          <div className="muted small">{defsDone}/{p.definitions.length} approved or completed</div>
          <Bar c={{ total: p.definitions.length, done: defsDone, active: 0, blocked: 0, todo: 0 }} />
          <div className="legend">{p.definitions.map((d) => <span key={d.name} className={d.done ? 'k done' : 'k'}>{d.name}</span>)}</div>
        </div>
        <div className="stat">
          <div className="stat-title">Work items</div>
          <div className="stat-big">{p.tickets.total}</div>
          <div className="muted small">in {p.packages.length} package{p.packages.length === 1 ? '' : 's'}</div>
          <Bar c={p.tickets} />
          <div className="legend">
            <span className="k active">In progress {p.tickets.active}</span>
            <span className="k blocked">Blocked {p.tickets.blocked}</span>
            <span className="k done">Completed {p.tickets.done}</span>
          </div>
        </div>
        <div className="stat">
          <div className="stat-title">Acceptance examples</div>
          <div className="stat-big">{p.examples.passed}/{p.examples.total}</div>
          <div className="muted small" title="An example counts as verified when its ticket is merged and the acceptance tests for that ticket passed.">verified</div>
          <div className="triple">
            <div><strong className="c-done">{p.examples.passed}</strong><span>Passed</span></div>
            <div><strong className="c-blocked">{p.examples.failed}</strong><span>Failed</span></div>
            <div><strong>{p.examples.notVerified}</strong><span>Not verified</span></div>
          </div>
        </div>
        <div className="stat">
          <div className="stat-title">Effort</div>
          <div className="stat-big">{p.effort.runs}</div>
          <div className="muted small">agent runs, {minutes} min</div>
          <div className="triple">
            <div><strong className={p.effort.failedRuns ? 'c-blocked' : ''}>{p.effort.failedRuns}</strong><span>Failed runs</span></div>
            <div><strong>{p.effort.reworkedTickets}</strong><span>Reworked</span></div>
            <div><strong>{p.effort.tokens ? `${Math.round(p.effort.tokens / 1000)}k` : 'n/a'}</strong><span>Tokens</span></div>
          </div>
        </div>
      </div>

      <section className="card packages">
        <div className="packages-head">
          <h3>Work package progress</h3>
          <div className="segmented">
            {(['all', 'active', 'blocked'] as const).map((f) => (
              <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'active' ? 'Active' : 'Blocked'}</button>
            ))}
          </div>
        </div>
        {p.packages.length === 0 && <p className="muted">Work packages appear here once the planning stage has cut the work into tickets.</p>}
        {p.packages.length > 0 && shown.length === 0 && <p className="muted">No packages match this filter.</p>}
        {shown.map((k, i) => (
          <details key={k.name} className="package">
            <summary>
              <span className="pk-id">WP-{String(p.packages.indexOf(k) + 1).padStart(2, '0')}</span>
              <span className="pk-name" title={k.name}>{k.name}</span>
              <span className={`pill pk-${k.status}`}>{PACKAGE_LABEL[k.status]}</span>
              <Bar c={k} />
              <span className="pk-count">{k.done}/{k.total} done</span>
              <span className="pk-blocked">{k.blocked > 0 ? `${k.blocked} blocked` : ''}</span>
            </summary>
            <ul className="pk-tickets">
              {k.tickets.map((t) => (
                <li key={t.id}>
                  <span className={`dot t-${t.status}`} /> <strong>{t.id}</strong> {t.title}
                  <span className="muted small"> · {TICKET_LABEL[t.status]}{t.examples.length ? ` · ${t.examples.map((e) => `${e} ${p.examples.states[e] === 'passed' ? '✓' : p.examples.states[e] === 'failed' ? '✗' : '–'}`).join('  ')}` : ''}{t.attempts > 1 ? ` · ${t.attempts} attempts` : ''}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>
    </div>
  );
}
