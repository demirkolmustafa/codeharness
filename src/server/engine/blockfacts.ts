import { STAGE_INFO } from '../../shared/pipeline.ts';
import type { Blocked, Project } from '../../shared/types.ts';
import { failureLines } from './checks.ts';

/** What the harness knows the moment work stops, with no agent involved: where it stopped and which lines name the failure. */
export function blockFacts(p: Project): Pick<Blocked, 'stage' | 'ticketId' | 'headline' | 'failing' | 'check' | 'interrupted'> {
  const t = p.tickets.find((x) => x.status === 'blocked');
  const stage = STAGE_INFO[p.stage].title;
  const error = (p.error ?? 'No reason was recorded.').trim();
  // Stopped by a restart of the harness, not by anything in the product: nothing failed, the work only needs to be continued.
  if (/^The harness was stopped while this step was running/.test(error)) return { stage: p.stage, failing: [], interrupted: true, headline: `The harness was restarted while the team was working on the stage "${stage}". Nothing is wrong with your product: the work only needs to be continued.` };
  if (t) {
    const failing = (t.checks ?? []).filter((c) => !c.ok);
    const lines = failing.flatMap((c) => failureLines(c.output, 3)).slice(0, 4);
    const review = !failing.length && t.attemptLog?.at(-1)?.outcome === 'review_changes';
    return {
      stage: p.stage,
      ticketId: t.id,
      check: failing[0]?.name,
      failing: lines,
      headline: failing.length
        ? `Ticket ${t.id}, "${t.title}", is not finished: after ${t.attempts} attempt(s), ${failing.length === 1 ? `its ${failing[0]!.name} check still fails` : `${failing.length} of its checks still fail (${failing.map((c) => c.name).join(', ')})`}.`
        : review
          ? `Ticket ${t.id}, "${t.title}", is not finished: after ${t.attempts} attempt(s), the reviewer still asks for changes.`
          : `Ticket ${t.id}, "${t.title}", is not finished after ${t.attempts} attempt(s).`,
    };
  }
  const first = error.split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ').slice(0, 300);
  return { stage: p.stage, failing: failureLines(error, 4), headline: `The work stopped at the stage "${stage}". ${first}` };
}

