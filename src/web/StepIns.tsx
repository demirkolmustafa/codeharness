import type { Project } from '../shared/types.ts';
import { duration, stepIns, stepInsByWeek } from '../shared/views.ts';
import type { ProjectSummary } from './api.ts';

const WHY: Record<string, string> = {
  approval: 'An approval you chose to give',
  questions: 'Questions for you',
  asked: 'The team stopped to ask you',
  stopped: 'The harness would not decide alone',
  blocked: 'The work was blocked',
};

/** How often this project needed its owner, split into what the process calls for and what was a rescue. */
export function StepInCard({ project }: { project: Project }) {
  const s = stepIns(project);
  if (s.events.length === 0) return null;
  const rescues = s.events.filter((e) => !e.planned);
  return (
    <section className="card">
      <h3>How often you were needed</h3>
      <p className="muted small">A team that runs by itself needs you for decisions, not for rescues. So the two are counted apart. The second number is the one to watch: the lower it is, the more the work went from plan to finished without you.</p>
      <div className="stepins">
        <div className="stepin planned">
          <b>{s.planned}</b>
          <strong>planned</strong>
          <span className="muted small">{s.by.approval} approval(s) you chose to give, {s.by.questions} round(s) of questions.{s.sentBack > 0 ? ` You sent ${s.sentBack} back for changes.` : ''}</span>
        </div>
        <div className={`stepin ${s.unplanned === 0 ? 'none' : 'rescue'}`}>
          <b>{s.unplanned}</b>
          <strong>unplanned</strong>
          <span className="muted small">{s.unplanned === 0 ? 'Nothing needed rescuing.' : `${s.by.blocked} time(s) the work was blocked, ${s.by.asked} time(s) the team stopped to ask, ${s.by.stopped} time(s) the harness would not decide alone.`}</span>
        </div>
        {s.ticketsDone > 0 && (
          <div className="stepin tickets">
            <b>{s.ticketsUntouched}<small> of {s.ticketsDone}</small></b>
            <strong>tickets without you</strong>
            <span className="muted small">Finished tickets that went from the plan to the main version with no approval, question or rescue of their own.</span>
          </div>
        )}
      </div>
      {rescues.length > 0 && (
        <details className="evidence">
          <summary>The {rescues.length} unplanned time(s), newest first</summary>
          <ul className="stepin-list">
            {[...rescues].reverse().map((e) => (
              <li key={e.at}>
                <span className="muted small">{new Date(e.at).toLocaleString()}</span> <strong>{WHY[e.why]}</strong>{e.ticketId ? ` (${e.ticketId})` : ''}: {e.what} <span className="muted small">It waited {duration(e.seconds)}.</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {s.selfRepaired > 0 && <p className="muted small">{s.selfRepaired} more time(s) the team was blocked and got out by itself, on its advisor's recommendation. Those are not counted above, because you were not needed.</p>}
      {s.approximate && <p className="muted small">Some stops on this project were recorded before the harness kept the reason. Those are counted as planned approvals, so the unplanned number may be a little low.</p>}
    </section>
  );
}

/** The same count across every project, week by week. */
export function StepInTrend({ projects }: { projects: ProjectSummary[] }) {
  const weeks = stepInsByWeek(projects);
  if (weeks.every((w) => w.planned + w.unplanned === 0)) return null;
  const top = Math.max(1, ...weeks.map((w) => w.planned + w.unplanned));
  const now = weeks.at(-1)!;
  const before = weeks.at(-2);
  return (
    <section className="card">
      <h3>How often you were needed, week by week</h3>
      <p>
        This week, across all projects, you had to come to the rescue <strong>{now.unplanned} time(s)</strong>
        {before ? ` (last week: ${before.unplanned})` : ''}, and gave {now.planned} planned approval(s) or answer(s).
      </p>
      <div className="weeks" role="img" aria-label={weeks.map((w) => `Week of ${new Date(w.from).toLocaleDateString()}: ${w.unplanned} unplanned, ${w.planned} planned`).join('. ')}>
        {weeks.map((w) => (
          <div key={w.from} className="week">
            <div className="week-bars">
              <span className="bar rescue" style={{ height: `${(w.unplanned / top) * 100}%` }} title={`${w.unplanned} unplanned`} />
              <span className="bar planned" style={{ height: `${(w.planned / top) * 100}%` }} title={`${w.planned} planned`} />
            </div>
            <span className="week-n"><b>{w.unplanned}</b> / {w.planned}</span>
            <span className="muted small">{new Date(w.from).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
          </div>
        ))}
      </div>
      <p className="muted small">Under each week: <b>unplanned</b> / planned. Unplanned means the work was blocked, the team stopped to ask, or the harness would not decide alone. Each project's own page lists them.</p>
    </section>
  );
}
