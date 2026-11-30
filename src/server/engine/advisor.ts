import crypto from 'node:crypto';
import { z } from 'zod';
import { ADVICE_ACTIONS, type AdviceAction, type AdvisorMessage, type Blocked, type Project, type Ticket } from '../../shared/types.ts';
import { STAGE_INFO } from '../../shared/pipeline.ts';
import { readRunLog, workDir } from '../core/store.ts';
import { failureLines } from './checks.ts';
import { checkoutClean, removeClean, shaOf } from './git.ts';
import { branchOf, decideGate, isAdvising, isLive, mustLoad, onBlocked, requestTestRewrite, retry, setAdvising } from './orchestrator.ts';
import { getSettings } from '../agents/registry.ts';
import { persist, runAgentForJson } from './runner.ts';

// The owner's advisor: an independent, read-only agent that can be asked about
// the project at any time. It works in its own clean copy of the main version,
// so it never disturbs the team, and it changes nothing. What it recommends
// becomes buttons; only the owner's click carries anything out, and only
// through the same paths the approval boxes use.

const AdviceSchema = z.object({
  reply: z.string().min(1).max(8000),
  options: z
    .array(z.object({ title: z.string().min(1).max(120), explanation: z.string().max(600).default(''), recommended: z.boolean().optional(), action: z.enum(ADVICE_ACTIONS).default('none'), note: z.string().max(4000).optional() }))
    .max(4)
    .default([]),
});

const VoiceSchema = z.object({ position: z.string().min(1).max(1500), wouldChoose: z.string().max(500).default(''), risk: z.string().max(500).default('') });
/**
 * The separate viewpoints heard before a big decision. Each is asked on a
 * different role, so that an owner who has put those roles on different models
 * gets views that do not share one model's blind spots.
 */
const VOICES = [
  { voice: 'sceptic', role: 'reviewer', lens: 'Challenge the premise. Is this the right problem? What assumption is unproven? What simpler thing would do?' },
  { voice: 'pragmatist', role: 'planner', lens: 'What gets a working product to real users soonest and cheapest? What can wait? What does each path cost in time and allowance?' },
  { voice: 'critic', role: 'security', lens: 'What can go wrong? Think of edge cases, the worst plausible outcome for users and their data, and what would be hard to undo.' },
] as const;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (cut; ${text.length - max} more characters)` : text);
const tail = (text: string, max: number) => (text.length > max ? `(earlier output cut)\n${text.slice(-max)}` : text);

/** The exact state the advice is about. Advice for a state that has passed cannot be acted on. */
export function stateKey(p: Project): string {
  return [p.status, p.stage, p.gate?.id ?? `${p.gate?.ticketId ?? ''}:${p.gate?.title ?? ''}`, (p.error ?? '').slice(0, 80), p.spec?.version ?? 0].join('|');
}

/** The ticket the owner is most likely asking about: the one waiting for them, stuck, or being built. */
function focusTicket(p: Project): Ticket | undefined {
  return (p.gate?.ticketId ? p.tickets.find((t) => t.id === p.gate!.ticketId) : undefined) ?? p.tickets.find((t) => t.status === 'blocked') ?? p.tickets.find((t) => t.status === 'in_progress');
}

/** What pressing a button could do in this state. */
export function availableActions(p: Project): AdviceAction[] {
  const actions: AdviceAction[] = [];
  const choosing = (p.gate?.stage === 'ideas' && p.ideas && !p.ideas.decided) || (p.gate?.stage === 'improve' && !p.gate.ticketId && p.refactoring && !p.refactoring.decided);
  // A request for information needs the owner's own answer; a list of choices needs their own ticks.
  if (p.status === 'awaiting_approval' && p.gate && !choosing && p.gate.escalation?.kind !== 'question') actions.push('approve', 'decline');
  if (p.status === 'failed') actions.push('retry');
  const ticketAtIssue = p.stage === 'build' && p.spec && ((p.status === 'awaiting_approval' && p.gate?.ticketId) || (p.status === 'failed' && p.tickets.some((t) => t.status === 'blocked')));
  if (ticketAtIssue && (focusTicket(p)?.examples.length ?? 0) > 0) actions.push('rewrite_tests');
  if (ticketAtIssue) actions.push('spec_change');
  return [...actions, 'none'];
}

/** Everything about the project's present state that is not in its files, written out for the advisor. */
export function situation(p: Project): string {
  const parts: string[] = [];
  parts.push(`Project "${p.name}". Stage: ${STAGE_INFO[p.stage].title} (${STAGE_INFO[p.stage].plain}) Status: ${p.status.replace(/_/g, ' ')}. Autonomy: ${p.autonomy.replace(/_/g, ' ')}.${p.spec ? ` The specification is approved and frozen at version ${p.spec.version}.` : ' The specification is not approved yet.'}`);
  if (p.status === 'awaiting_approval' && p.gate) {
    const g = p.gate;
    parts.push(`### What is waiting for the owner\n\n**${g.title}**\n\n${clip(g.summary, 5000)}${g.reasons?.length ? `\n\nWhy the team stopped at any autonomy level: ${g.reasons.join(' ')}` : ''}${g.escalation ? `\n\nThis is a request from a developer (kind: ${g.escalation.kind}).${g.escalation.questions?.length ? ` It asks: ${g.escalation.questions.map((q) => q.question).join(' | ')}` : ''}${g.escalation.paths?.length ? ` It asks to be allowed to change: ${g.escalation.paths.join(', ')}` : ''}` : ''}${g.artifacts.length ? `\n\nDocuments shown with it: ${g.artifacts.join(', ')}` : ''}`);
  }
  if (p.status === 'awaiting_answers') parts.push(`### What is waiting for the owner\n\nThe team asked these questions:\n${p.questions.filter((q) => q.answer === undefined).map((q) => `- ${q.question}${q.options?.length ? ` (options: ${q.options.join(' / ')}; the team recommends: ${q.recommended ?? 'none'})` : ''}`).join('\n')}`);
  if (p.status === 'failed') parts.push(`### The team is blocked\n\n${clip(p.error ?? 'No reason was recorded.', 4000)}`);
  if (p.waiting) parts.push(`The team is waiting until ${p.waiting.until}: ${p.waiting.reason}`);

  if (p.tickets.length) parts.push(`### Tickets\n\n${p.tickets.map((t) => `- ${t.id} ${t.title} — ${t.status.replace(/_/g, ' ')}, ${t.attempts} attempt(s), ${t.discipline}${t.sensitive ? ', sensitive' : ''}${t.dependsOn.length ? `, after ${t.dependsOn.join(', ')}` : ''}`).join('\n')}`);

  const t = focusTicket(p);
  if (t) {
    const failing = (t.checks ?? []).filter((c) => !c.ok);
    const lastRun = [...p.runs].reverse().find((r) => r.ticketId === t.id && r.task !== 'advise');
    parts.push(
      [
        `### Ticket ${t.id} in detail`,
        `Its code so far is on the branch \`${branchOf(t)}\` (it may not exist if nothing was built yet).`,
        `Description written for developers:\n${clip(t.description, 2500)}`,
        `Approved examples it must satisfy: ${t.examples.join(', ') || 'none'}. Files it may change: ${t.allowedPaths.join(', ') || 'not limited'}.`,
        t.attemptLog?.length ? `Attempts so far:\n${t.attemptLog.slice(-8).map((a) => `- attempt ${a.n} (${a.task}): ${a.outcome.replace(/_/g, ' ')}. ${a.error}${a.changed.length ? ` Changed: ${a.changed.slice(0, 8).join(', ')}` : ''}`).join('\n')}` : '',
        failing.length ? `Checks failing now: ${failing.map((c) => `${c.name} (\`${c.command}\`)`).join(', ')}.\nLines that name the failure:\n${failing.flatMap((c) => failureLines(c.output, 12)).map((l) => `  ${l}`).join('\n')}\n\nEnd of the failing check's output:\n\`\`\`\n${tail(failing[0]!.output, 3500)}\n\`\`\`` : '',
        t.review ? `Last review: ${t.review.verdict}. ${clip(t.review.summary, 800)}${t.review.findings.length ? `\nFindings:\n${t.review.findings.map((f) => `- [${f.severity}] ${f.file ?? ''} ${f.summary}`).join('\n')}` : ''}` : '',
        t.warnings?.length ? `Warnings recorded: ${t.warnings.join(' ')}` : '',
        lastRun ? `End of the log of its last agent run (${lastRun.role}, ${lastRun.task}, ${lastRun.status}${lastRun.note ? `; note: ${lastRun.note}` : ''}):\n\`\`\`\n${tail(readRunLog(p.id, lastRun.id), 3000)}\n\`\`\`` : '',
      ].filter(Boolean).join('\n\n'),
    );
  }
  if (p.verification) parts.push(`### Testing\n\nVerdict: ${p.verification.verdict}. ${p.verification.findings.length} finding(s)${p.verification.findings.length ? `:\n${p.verification.findings.slice(0, 12).map((f) => `- [${f.severity}] ${f.title} (${f.source})`).join('\n')}` : '.'}`);
  if (p.security) parts.push(`### Security\n\nVerdict: ${p.security.verdict}. ${p.security.findings.length} finding(s)${p.security.findings.length ? `:\n${p.security.findings.slice(0, 12).map((f) => `- [${f.severity}] ${f.title}${f.file ? ` (${f.file})` : ''}`).join('\n')}` : '.'}`);
  if (p.ownerAnswers?.length) parts.push(`### What the owner already told the team\n\n${p.ownerAnswers.slice(-8).map((a) => `- (on ${a.ticketId}) ${clip(a.answer.replace(/\s+/g, ' '), 300)}`).join('\n')}`);

  const can = availableActions(p);
  const meaning: Record<AdviceAction, string> = {
    approve: 'approve what is waiting, with an optional note',
    decline: 'decline it or ask for changes, with an instruction',
    retry: 'have the team try the blocked work again, with optional guidance',
    rewrite_tests: `have the QA engineer write the acceptance tests of ticket ${t?.id ?? 'unknown'} again; the specification stays as it is`,
    spec_change: `change the specification (it is frozen at version ${p.spec?.version ?? 1}); the affected ticket is ${t?.id ?? 'unknown'}`,
    none: 'advice only, no button',
  };
  parts.push(`### What the owner can do right now\n\nAvailable actions for your options:\n${can.map((a) => `- \`${a}\`: ${meaning[a]}`).join('\n')}${can.length === 1 ? '\n\nNothing is waiting for a decision at this moment, so you can only advise.' : ''}`);
  return clip(parts.join('\n\n'), 30_000);
}

const say = (p: Project, m: Omit<AdvisorMessage, 'id' | 'at'>): AdvisorMessage => {
  const message = { id: crypto.randomBytes(5).toString('hex'), at: new Date().toISOString(), ...m };
  p.advisor = [...(p.advisor ?? []), message].slice(-60);
  return message;
};

const thinking = new Map<string, Promise<void>>();
/** Resolves when the advisor has answered (used by tests). */
export const whenAdvised = (id: string): Promise<void> => thinking.get(id) ?? Promise.resolve();

/**
 * The owner asks the advisor something. The question is recorded at once; the
 * answer arrives in the conversation when the advisor has finished reading.
 */
export function askAdvisor(id: string, text: string, council = false): Project {
  const question = text.trim();
  if (!question) throw new Error('Type a question for the advisor.');
  if (isAdvising(id)) throw new Error('The advisor is still writing its previous answer.');
  const project = mustLoad(id);
  say(project, { from: 'owner', text: question });
  persist(project);
  setAdvising(id, true);
  const work = (async () => {
    const dir = workDir(project.id, 'advisor');
    try {
      await checkoutClean(project.workspace, await shaOf(project.workspace, 'main'), dir);
      const key = stateKey(project);
      const conversation = (project.advisor ?? []).slice(-11, -1).map((m) => `${m.from === 'owner' ? 'Owner' : 'You'}: ${clip(m.text, 1500)}`).join('\n\n') || '(this is the first message)';
      // For a big decision the owner can ask for separate viewpoints first. One after another: they share the working copy.
      const voices: NonNullable<AdvisorMessage['voices']> = [];
      if (council) {
        for (const v of VOICES) {
          try {
            const said = await runAgentForJson(project, { role: v.role, task: 'council_voice', label: `the ${v.voice}`, cwd: dir, outputFile: `.harness/tmp/voice-${v.voice}-${Date.now()}.json`, vars: { ownerMessage: clip(question, 4000), situation: situation(project), voice: v.voice, lens: v.lens } }, VoiceSchema);
            voices.push({ voice: v.voice, ...said });
          } catch {
            // A missing voice makes the council smaller, not impossible.
          }
        }
      }
      const heard = voices.length
        ? `## Other viewpoints you asked for\n\nThese people were asked separately. Weigh them; do not just average them. In your reply add a part **Where the viewpoints disagree** that says, in two or three points, what they disagree on and which side you take and why.\n\n${voices.map((v) => `**The ${v.voice}:** ${v.position}\nWould choose: ${v.wouldChoose}\nRisk if ignored: ${v.risk}`).join('\n\n')}`
        : '';
      const out = await runAgentForJson(project, { role: 'advisor', task: 'advise', cwd: dir, outputFile: `.harness/tmp/advice-${Date.now()}.json`, vars: { ownerMessage: clip(question, 4000), situation: situation(project), conversation, council: heard } }, AdviceSchema);
      // While it was reading, the team may have moved on. The newest state is the one that counts.
      const now = isLive(id) ? project : mustLoad(id);
      if (now !== project) now.advisor = project.advisor;
      const can = new Set(availableActions(now));
      const moved = stateKey(now) !== key;
      say(now, {
        from: 'advisor',
        text: `${out.reply}${moved ? '\n\n*The project moved on while I was reading, so the buttons below may no longer apply. Ask me again for current options.*' : ''}`,
        // An action that is not possible in this state, or that lacks the instruction it needs, is shown as advice without a button.
        options: out.options.map((o) => ({ ...o, action: moved || !can.has(o.action) || ((o.action === 'decline' || o.action === 'spec_change' || o.action === 'rewrite_tests') && !o.note?.trim()) ? 'none' : o.action })),
        stateKey: stateKey(now),
        voices: voices.length ? voices : undefined,
      });
      persist(now);
    } catch (err) {
      const now = isLive(id) ? project : mustLoad(id);
      if (now !== project) now.advisor = project.advisor;
      say(now, { from: 'advisor', failed: true, text: `I could not answer: ${err instanceof Error ? err.message.slice(0, 600) : String(err)}` });
      persist(now);
    } finally {
      await removeClean(project.workspace, dir).catch(() => undefined);
      setAdvising(id, false);
      thinking.delete(id);
    }
  })();
  thinking.set(id, work);
  return project;
}

/** The owner pressed the button of one of the advisor's options. */
export async function actOnAdvice(id: string, messageId: string, index: number, byTeam = false): Promise<Project> {
  if (isAdvising(id)) throw new Error('The advisor is still writing. Wait for it, then choose.');
  const project = mustLoad(id);
  const message = project.advisor?.find((m) => m.id === messageId);
  const option = message?.options?.[index];
  if (!message || !option || option.action === 'none') throw new Error('That option has no action to carry out.');
  if (message.chosen !== undefined) throw new Error('An option of this advice was already carried out.');
  if (message.stateKey !== stateKey(project) || !availableActions(project).includes(option.action)) throw new Error('The project has moved on since this advice was written. Ask the advisor again.');
  const note = (option.note ?? '').trim();
  const record = (p: Project) => {
    const m = p.advisor?.find((x) => x.id === messageId);
    if (m) m.chosen = index;
    persist(p);
  };

  if (option.action === 'rewrite_tests') {
    if (project.status === 'awaiting_approval' && project.gate?.ticketId) {
      // The same path as a developer's own report that a test is wrong, once the owner has agreed.
      project.gate.escalation = { kind: 'test_wrong', reason: note, proposal: '' };
      record(project);
      return decideGate(id, 'approve', '');
    }
    const stuck = project.tickets.find((t) => t.status === 'blocked')!;
    requestTestRewrite(stuck, note);
    stuck.feedback = 'The acceptance tests of this ticket were found to be wrong or unreliable, and the QA engineer has written them again. Read them before you continue, and make them pass.';
    record(project);
    return retry(id, '', false, byTeam);
  }
  if (option.action === 'spec_change') {
    const proposal = `Proposed by the owner's advisor and approved by the owner:\n\n${note}`;
    const told = `The product owner changed the specification. The change: ${note}\n\nThe specification and the acceptance tests have been updated; read them again before you continue.`;
    if (project.status === 'awaiting_approval' && project.gate?.ticketId) {
      // The same path as a developer's own request to change the specification, once the owner has approved it.
      project.gate.escalation = { kind: 'spec_change', reason: 'The specification has to change for this ticket to be completed.', proposal: note };
      record(project);
      return decideGate(id, 'approve', '');
    }
    const stuck = project.tickets.find((t) => t.status === 'blocked')!;
    project.pendingAmendment = { ticketId: stuck.id, proposal };
    stuck.feedback = told;
    record(project);
    return retry(id);
  }
  record(project);
  if (option.action === 'retry') return retry(id, note, false, byTeam);
  return decideGate(id, option.action === 'approve' ? 'approve' : 'changes', note);
}

// ---------- when the team is blocked ----------

const ReportSchema = z.object({
  why: z.string().min(1).max(1500),
  checked: z.array(z.string().max(300)).max(4).default([]),
  unsure: z.string().max(500).default(''),
  options: z
    .array(z.object({ title: z.string().min(1).max(120), next: z.string().max(500).default(''), cost: z.string().max(300).default(''), risk: z.string().max(400).default(''), sure: z.enum(['checked', 'inferred']).catch('inferred'), recommended: z.boolean().optional(), action: z.enum(ADVICE_ACTIONS).default('none'), note: z.string().max(4000).optional() }))
    .max(4)
    .default([]),
});

/** What the team may do by itself: these change nothing the owner approved. Changing the specification, approving or declining never qualifies. */
const SAFE_ALONE: ReadonlySet<AdviceAction> = new Set(['retry', 'rewrite_tests']);

/** What the harness knows the moment work stops, with no agent involved: where it stopped and which lines name the failure. */
export function blockFacts(p: Project): Pick<Blocked, 'stage' | 'ticketId' | 'headline' | 'failing' | 'check'> {
  const t = p.tickets.find((x) => x.status === 'blocked');
  const stage = STAGE_INFO[p.stage].title;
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
  const error = (p.error ?? 'No reason was recorded.').trim();
  const first = error.split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ').slice(0, 300);
  return { stage: p.stage, failing: failureLines(error, 4), headline: `The work stopped at the stage "${stage}". ${first}` };
}

const blockKey = (p: Project) => `${p.stage}:${p.tickets.find((t) => t.status === 'blocked')?.id ?? ''}`;

/**
 * Work has stopped blocked. Put what the harness knows in front of the owner at
 * once, have the advisor work out why and what can be done, and, where the
 * advisor's recommendation changes nothing the owner approved, let the team
 * try it once by itself before the owner is needed at all.
 */
async function explainBlock(id: string): Promise<(() => void) | undefined> {
  const settings = getSettings();
  if (settings.blockedReports === false || isAdvising(id)) return undefined;
  const project = mustLoad(id);
  if (project.status !== 'failed') return undefined;
  const key = blockKey(project);
  const tried = (project.autoTried ?? []).filter((t) => t.key === key);
  project.blocked = { at: new Date().toISOString(), ...blockFacts(project), status: 'thinking', tried: tried.length ? tried.map(({ title, at }) => ({ title, at })) : undefined };
  persist(project);
  setAdvising(id, true);
  const dir = workDir(project.id, 'advisor');
  try {
    await checkoutClean(project.workspace, await shaOf(project.workspace, 'main'), dir);
    const facts = [project.blocked.headline, project.blocked.failing.length ? `The lines of check output that name the failure:\n${project.blocked.failing.map((l) => `- ${l}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
    const out = await runAgentForJson(project, { role: 'advisor', task: 'blocked_report', cwd: dir, outputFile: `.harness/tmp/blocked-${Date.now()}.json`, vars: { facts, situation: situation(project), tried: tried.length ? `## What the team already tried by itself\n\n${tried.map((t) => `- ${t.title}`).join('\n')}\n\nIt did not get the team out. Do not recommend the same thing again.` : '' } }, ReportSchema);
    const now = mustLoad(id);
    if (now.status !== 'failed' || !now.blocked) return undefined; // the owner acted while the advisor was reading
    const can = new Set(availableActions(now));
    const options = out.options.map((o) => ({ ...o, explanation: o.next, action: !can.has(o.action) || ((o.action === 'spec_change' || o.action === 'rewrite_tests') && !o.note?.trim()) ? ('none' as const) : o.action }));
    const message = say(now, { from: 'advisor', text: `**Why the team is blocked**\n\n${out.why}${out.checked.length ? `\n\n**What I checked**\n\n${out.checked.map((c) => `- ${c}`).join('\n')}` : ''}${out.unsure ? `\n\n**What I am not sure of**\n\n- ${out.unsure}` : ''}`, options, stateKey: stateKey(now) });
    Object.assign(now.blocked, { status: 'ready', why: out.why, checked: out.checked, unsure: out.unsure || undefined, messageId: message.id });
    const pick = options.findIndex((o) => o.recommended);
    const choice = options[pick];
    if (settings.selfRepair !== false && tried.length === 0 && choice && SAFE_ALONE.has(choice.action)) {
      // One try, by the team itself, at the advisor's own recommendation. The owner sees afterwards what was done.
      const at = new Date().toISOString();
      now.autoTried = [...(now.autoTried ?? []), { key, title: choice.title, at }];
      now.selfRepairs = [...(now.selfRepairs ?? []), { at, stage: now.stage, ticketId: now.blocked.ticketId, title: choice.title, headline: now.blocked.headline }].slice(-40);
      persist(now);
      return () => void actOnAdvice(id, message.id, pick, true).catch(() => undefined);
    }
    persist(now);
  } catch {
    const now = mustLoad(id);
    if (now.blocked) now.blocked.status = 'none'; // the plain facts and the ordinary buttons are still there
    persist(now);
  } finally {
    await removeClean(project.workspace, dir).catch(() => undefined);
    setAdvising(id, false);
  }
  return undefined;
}

onBlocked(explainBlock);
