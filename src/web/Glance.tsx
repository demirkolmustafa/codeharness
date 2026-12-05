import { ROLE_INFO, STAGE_INFO } from '../shared/pipeline.ts';
import { ROLES, STAGES, type Project, type RoleId, type Run, type StageId } from '../shared/types.ts';
import type { ProjectSummary } from './api.ts';

/** Each tab of a project's page answers one question. */
export type Tab = 'overview' | 'product' | 'built' | 'history' | 'files' | 'next';

const GROUP_COLOR: Record<string, string> = { Define: '#3b6fd4', Build: '#30a46c', Test: '#8e6ff7', Secure: '#d97a00', Document: '#0f9aa8', Advise: '#b0418f' };
const initials = (title: string) => title.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
const TASK_WORDS: Partial<Record<Run['task'], string>> = {
  questions: 'preparing questions for you', brief: 'writing the brief', spec: 'writing the specification', acceptance: 'writing the acceptance tests', implement: 'building', fix: 'repairing', review: 'reviewing', refactor: 'tidying the code',
  architecture: 'designing the system', ux_design: 'designing how people use it', plan: 'cutting the work into tickets', persona_test: 'trying the product', ux_test: 'checking it against the design', security: 'auditing the code', pentest: 'attacking a running copy',
  docs_write: 'writing the guides', docs_check: 'following the guides', advise: 'answering you', diagnose: 'finding out why a ticket is stuck', preflight: 'listing what it needs from you', env_check: 'checking the working environment', readiness: 'checking readiness for real use',
  arch_map: 'drawing the system', ux_screens: 'sketching the screens', retrospective: 'writing how the project went', premortem: 'imagining what could go wrong', review_standards: 'checking how it is written', vision: 'saying back what it understood', market_products: 'looking at similar products', market_opensource: 'looking for open-source to build on', market_practice: 'reading what users complain about', side_tasks: 'making your list for while it builds', side_suggest: 'preparing suggestions for you', polish: 'putting your decisions into the product', blocked_report: 'working out why the team is blocked', change_triage: 'sizing up your request', change_spec: 'writing your request into the specification', change_design: 'fitting your request into the design', change_plan: 'planning your request', acceptance_repair: 'checking failing tests against their examples', research: 'looking things up', interface_design: 'designing the core', threat_model: 'thinking like an attacker', explain: 'explaining more simply', council_voice: 'giving a viewpoint', outside: 'listing what it needs outside this computer', real_look: 'looking at the real sites and services', live_check: 'trying the product on the real thing',
};

/** The team as people: who is working now and on what, who has finished, who has not been needed yet. */
export function TeamBoard({ project, compact, small }: { project: Project; compact?: boolean; small?: boolean }) {
  const members = ROLES.map((role) => {
    const mine = project.runs.filter((r) => r.role === role);
    const working = mine.filter((r) => r.status === 'running');
    const last = mine.at(-1);
    return { role, info: ROLE_INFO[role], mine, working, last };
  }).filter((m) => !compact || m.working.length > 0 || m.mine.length > 0);
  if (members.length === 0) return null;
  return (
    small ? (
      // The whole team as small tiles: who exists, and who is working right now. Details are a pointer away.
      <div className="team small" role="list" aria-label="The team">
        {members.map(({ role, info, mine, working }) => {
          const now = working[0];
          const what = now ? `${TASK_WORDS[now.task] ?? now.task.replace(/_/g, ' ')}${now.ticketId ? ` ${now.ticketId}` : ''}` : mine.length ? `${mine.length} run${mine.length === 1 ? '' : 's'} so far` : 'not needed yet';
          return (
            <span key={role} role="listitem" className={`tile ${now ? 'working' : mine.length ? 'rested' : 'unused'}`} title={`${info.title}: ${what}. ${info.plain}`}>
              <span className="avatar" style={{ background: GROUP_COLOR[info.group] ?? '#667085' }} aria-hidden="true">{initials(info.title)}{now && <i className="pulse" />}</span>
              <span className="tile-name">{info.title}{working.length > 1 ? ` ×${working.length}` : ''}</span>
            </span>
          );
        })}
      </div>
    ) :
    <div className={`team ${compact ? 'compact' : ''}`}>
      {members.map(({ role, info, mine, working, last }) => {
        const now = working[0];
        const state = now ? 'working' : mine.length ? 'rested' : 'unused';
        const what = now ? `${TASK_WORDS[now.task] ?? now.task.replace(/_/g, ' ')}${now.ticketId ? ` ${now.ticketId}` : ''}${now.label ? ` (${now.label})` : ''}` : mine.length ? `${mine.length} run${mine.length === 1 ? '' : 's'} so far` : 'not needed yet';
        return (
          <div key={role} className={`member ${state}`} title={info.plain}>
            <span className="avatar" style={{ background: GROUP_COLOR[info.group] ?? '#667085' }} aria-hidden="true">{initials(info.title)}{now && <i className="pulse" />}</span>
            <span className="member-text">
              <strong>{info.title}</strong>
              <span className="member-what">{working.length > 1 ? `${working.length} at once: ` : ''}{what}</span>
              {last && <span className="muted member-model">{last.agent}{last.model ? ` · ${last.model}` : ''}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** What each stage leaves behind, and where the owner can look at it. */
function outputs(project: Project, stage: StageId, docs: string[]): { label: string; tab: Tab }[] {
  const has = (f: string) => docs.includes(f);
  const done = project.tickets.filter((t) => t.status === 'done').length;
  switch (stage) {
    case 'discover': return has('docs/brief.md') ? [{ label: 'the brief', tab: 'files' }] : [];
    case 'spec': return project.examples.length ? [{ label: `${project.examples.length} examples`, tab: 'product' }] : [];
    case 'ideas': return project.ideas?.items.length ? [{ label: `${project.ideas.items.length} ideas sorted`, tab: 'files' }] : [];
    case 'architecture': return [...(project.sketches?.screens.length ? [{ label: `${project.sketches.screens.length} screens sketched`, tab: 'product' as const }] : []), ...(project.archMap ? [{ label: 'the system map', tab: 'built' as const }] : has('docs/architecture.md') ? [{ label: 'the architecture', tab: 'files' as const }] : [])];
    case 'plan': return project.tickets.length ? [{ label: `${project.tickets.length} tickets`, tab: 'built' }] : [];
    case 'build': return project.tickets.length ? [{ label: `${done} of ${project.tickets.length} built`, tab: 'built' }] : [];
    case 'improve': return project.refactoring ? [{ label: 'code review', tab: 'built' }] : [];
    case 'verify': return project.verification ? [{ label: `testing: ${project.verification.verdict}`, tab: 'overview' }] : [];
    case 'security': return project.security ? [{ label: `security: ${project.security.verdict}`, tab: 'overview' }] : [];
    case 'document': return project.documentation ? [{ label: 'the guides', tab: 'files' }] : [];
    default: return project.retrospective ? [{ label: 'how it went', tab: 'files' }] : [];
  }
}

/** The stages as a path: where the project is, what each stage produced, what is still ahead. */
export function Journey({ project, docs, onOpen }: { project: Project; docs: string[]; onOpen: (tab: Tab) => void }) {
  const current = STAGES.indexOf(project.stage);
  const finished = project.status === 'done';
  const reached = finished ? STAGES.length : current;
  return (
    <div className="journey-wrap">
      <ol className="journey">
        {STAGES.map((s, i) => {
          const state = finished || i < current ? 'done' : i === current ? 'current' : 'todo';
          const made = state === 'todo' ? [] : outputs(project, s, docs);
          return (
            <li key={s} className={state} title={STAGE_INFO[s].plain}>
              <span className="j-dot">{state === 'done' ? '✓' : i + 1}</span>
              <span className="j-title">{STAGE_INFO[s].title}</span>
              {state === 'current' && !finished && <span className="j-here">you are here</span>}
              <span className="j-made">{made.map((m) => <button key={m.label} type="button" className="j-chip" onClick={() => onOpen(m.tab)}>{m.label}</button>)}</span>
            </li>
          );
        })}
      </ol>
      <p className="muted small journey-note">{finished ? 'All eleven stages are done.' : `Stage ${current + 1} of ${STAGES.length}: ${STAGE_INFO[project.stage].title}. ${reached} done, ${STAGES.length - reached - 1} still ahead. Click a small label to see what a stage produced.`}</p>
    </div>
  );
}

type Tone = 'green' | 'amber' | 'red';
/** One light and one sentence for a project: on track, waiting for the owner, or stuck. */
export function health(p: ProjectSummary): { tone: Tone; words: string } {
  // An agent that asks for permission waits only minutes, so this comes before everything else.
  if (p.approvals?.some((a) => a.status === 'pending')) return { tone: 'amber', words: 'An agent is waiting for your permission. It waits only a few minutes.' };
  if (p.status === 'failed') return { tone: 'red', words: 'Stuck: the team stopped with a problem and needs you to look.' };
  if (p.status === 'awaiting_approval') return { tone: 'amber', words: p.gate?.escalation?.kind === 'question' ? 'Waiting for an answer from you.' : `Waiting for your decision: ${p.gate?.title ?? 'an approval'}.` };
  if (p.status === 'awaiting_answers') return { tone: 'amber', words: `Waiting for you: ${p.questions.filter((q) => q.answer === undefined).length} question(s) from the team.` };
  if (p.status === 'done') return p.publish?.proposal ? { tone: 'amber', words: 'Finished; its pull request needs attention.' } : { tone: 'green', words: 'Finished.' };
  if (p.waiting) return { tone: 'amber', words: 'Paused until an account\'s usage limit resets.' };
  const stuck = p.tickets.filter((t) => t.status === 'blocked').length;
  return stuck ? { tone: 'red', words: `${stuck} ticket(s) stuck.` } : { tone: 'green', words: `On track: the team is at the ${STAGE_INFO[p.stage].title} stage.` };
}

/** Every project as a card with a light, a sentence and how far along it is. */
export function ProjectCards({ projects }: { projects: ProjectSummary[] }) {
  const order: Record<Tone, number> = { red: 0, amber: 1, green: 2 };
  const rows = projects.map((p) => ({ p, h: health(p) })).sort((a, b) => order[a.h.tone] - order[b.h.tone] || Number(a.p.status === 'done') - Number(b.p.status === 'done'));
  return (
    <div className="project-cards">
      {rows.map(({ p, h }) => {
        const stage = p.status === 'done' ? STAGES.length : STAGES.indexOf(p.stage);
        const built = p.tickets.filter((t) => t.status === 'done').length;
        return (
          <a key={p.id} className={`project-card ${h.tone}`} href={`#/p/${p.id}`}>
            <span className={`traffic ${h.tone}`} role="img" aria-label={h.tone === 'green' ? 'on track' : h.tone === 'amber' ? 'waiting for you' : 'stuck'} />
            <span className="pc-main">
              <strong>{p.name}{p.demo && <span className="pill off">demo</span>}</strong>
              <span>{h.words}</span>
              <span className="pc-bars">
                <span className="pc-bar" title={`Stage ${Math.min(stage + 1, STAGES.length)} of ${STAGES.length}`}><i style={{ width: `${(Math.min(stage, STAGES.length) / STAGES.length) * 100}%` }} /></span>
                <span className="muted small">{p.status === 'done' ? 'all stages done' : `stage ${stage + 1} of ${STAGES.length}`}{p.tickets.length ? ` · ${built} of ${p.tickets.length} tickets built` : ''}</span>
              </span>
            </span>
          </a>
        );
      })}
    </div>
  );
}

/** Testing, security and readiness as three tiles: a verdict, the counts, and the serious items. */
export function Scorecard({ project }: { project: Project }) {
  const tiles: { key: string; title: string; verdict: 'pass' | 'fail' | 'pending'; words: string; counts: [string, number][]; serious: string[] }[] = [];
  const v = project.verification;
  if (v) {
    const count = (s: string) => v.findings.filter((f) => f.severity === s).length;
    tiles.push({ key: 'test', title: 'Tried by testers', verdict: v.verdict, words: v.verdict === 'pass' ? 'People could use it without serious trouble.' : 'Testers hit serious problems.', counts: [['blocker', count('blocker')], ['major', count('major')], ['minor', count('minor')]], serious: v.findings.filter((f) => f.severity !== 'minor').map((f) => f.title) });
  }
  const s = project.security;
  if (s) {
    const count = (sev: string) => s.findings.filter((f) => f.severity === sev).length;
    tiles.push({ key: 'sec', title: 'Security', verdict: s.verdict, words: s.verdict === 'pass' ? 'No serious weakness was found.' : 'A serious weakness was found.', counts: [['critical', count('critical')], ['high', count('high')], ['medium', count('medium')], ['low', count('low')]], serious: s.findings.filter((f) => f.severity === 'critical' || f.severity === 'high').map((f) => f.title) });
  }
  const r = project.readiness;
  if (r) {
    const count = (sev: string) => r.findings.filter((f) => f.severity === sev).length;
    tiles.push({ key: 'ready', title: 'Ready for real use', verdict: r.verdict === 'ready' ? 'pass' : 'fail', words: r.verdict === 'ready' ? 'Nothing would hurt users on a bad day.' : 'Something would stop or hurt real users.', counts: [['blocker', count('blocker')], ['major', count('major')], ['minor', count('minor')]], serious: r.findings.filter((f) => f.severity === 'blocker').map((f) => f.title) });
  }
  if (tiles.length === 0) return null;
  return (
    <div className="scorecard">
      {tiles.map((t) => (
        <div key={t.key} className={`score ${t.verdict}`}>
          <div className="score-top"><span className="shield" aria-hidden="true">{t.verdict === 'pass' ? '✓' : '!'}</span><div><strong>{t.title}</strong><span className="score-verdict">{t.verdict === 'pass' ? 'Passed' : 'Needs attention'}</span></div></div>
          <p>{t.words}</p>
          <div className="score-counts">{t.counts.map(([name, n]) => <span key={name} className={n > 0 ? `has sev-${name}` : ''}><b>{n}</b> {name}</span>)}</div>
          {t.serious.length > 0 && <ul>{t.serious.slice(0, 4).map((x) => <li key={x}>{x}</li>)}</ul>}
        </div>
      ))}
    </div>
  );
}

export type { RoleId };
