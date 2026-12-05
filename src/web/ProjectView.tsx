import { SideCard } from './Side.tsx';
import { StepInCard } from './StepIns.tsx';
import { WhereItWent } from './ProgressView.tsx';
import type { Tab } from './Glance.tsx';
import { BlockedPanel, SelfRepairNote } from './Blocked.tsx';
import { ChangeHosts } from './Tools.tsx';
import { Competitors, FeatureMap, MarketFindings, OwnFeatures } from './MarketView.tsx';
import { ProofCard } from './Proof.tsx';
import { ApprovalCards, RealCard } from './Real.tsx';
import { RequestsCard } from './Requests.tsx';
import { Journey, Scorecard, TeamBoard } from './Glance.tsx';
import { GlossaryContext, Md, parseGlossary } from './Md.tsx';
import { ArchitectureView } from './ArchitectureView.tsx';
import { ProductView } from './ProductView.tsx';
import { LessonsCard } from './Lessons.tsx';
import { AdvisorPanel } from './AdvisorPanel.tsx';
import { PublishPanel } from './PublishPanel.tsx';
import { readable } from '../shared/readable.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTONOMY_INFO, ROLE_INFO, STAGE_INFO } from '../shared/pipeline.ts';
import { AUTONOMY_LEVELS, IDEA_DECISIONS, STAGES, type Autonomy, type DiaryLine, type Example, type IdeaDecision, type Project, type Run, type Ticket, type TicketStatus } from '../shared/types.ts';
import { api, onServerEvent, type ProjectDetail } from './api.ts';
import { STATUS_LABEL, TICKET_LABEL } from './labels.ts';
import { Interview } from './Interview.tsx';
import { ProgressView } from './ProgressView.tsx';
import { PlanView, StepStrip, TimelineView } from './TicketViews.tsx';

export function ProjectView({ id }: { id: string }) {
  const [detail, setDetail] = useState<ProjectDetail>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  // Logs, commands and file paths are hidden unless the owner asks for them. The choice is remembered on this computer.
  const [technical, setTechnical] = useState(() => { try { return localStorage.getItem('codeharness.technical') === '1'; } catch { return false; } });
  const showTechnical = (on: boolean) => { setTechnical(on); try { localStorage.setItem('codeharness.technical', on ? '1' : '0'); } catch { /* remembered for this visit only */ } };
  const [retryNote, setRetryNote] = useState('');
  const [glossary, setGlossary] = useState<Record<string, string>>({});
  const hasGlossary = detail?.docs.includes('docs/glossary.md');
  useEffect(() => {
    if (!hasGlossary) return;
    api.artifact(id, 'docs/glossary.md').then((a) => setGlossary(parseGlossary(a.content))).catch(() => undefined);
  }, [id, hasGlossary]);
  const [advisorOpen, setAdvisorOpen] = useState(() => { try { return localStorage.getItem('advisor') !== 'closed'; } catch { return true; } });
  const showAdvisor = (open: boolean) => { setAdvisorOpen(open); try { localStorage.setItem('advisor', open ? 'open' : 'closed'); } catch { /* remembering it is a convenience only */ } };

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
  const askAdvisor = (question: string) => { showAdvisor(true); void act(() => api.askAdvisor(id, question)); };

  return (
    <GlossaryContext.Provider value={glossary}>
    <div className={`project-layout ${advisorOpen ? 'with-advisor' : ''}`}>
    <div className={`page ${technical ? '' : 'plain'}`}>
      <header className="project-head">
        <div>
          <h1>{project.name}{project.demo && <span className="pill off">demo</span>}{project.spec && <span className="pill ok" title="The approved examples are frozen. Agents cannot change them.">spec v{project.spec.version} frozen</span>}</h1>
          <p className="muted small tech-only">Folder: <code>{project.workspace}</code></p>
        </div>
        <label className="field inline">
          <span>Autonomy</span>
          <select value={project.autonomy} title={AUTONOMY_INFO[project.autonomy].plain} onChange={(e) => act(() => api.setAutonomy(id, e.target.value as Autonomy))}>
            {AUTONOMY_LEVELS.map((a) => <option key={a} value={a}>{AUTONOMY_INFO[a].title}</option>)}
          </select>
        </label>
      </header>

      <ApprovalCards project={project} onChanged={load} />

      <Journey project={project} docs={docs} onOpen={setTab} />

      <section className={`card now ${project.status}`}>
        <div className="now-head">
          <span className={`pill status ${project.status}`}>{project.status === 'awaiting_approval' && project.gate?.escalation ? (project.gate.escalation.kind === 'question' ? 'Needs your answer' : 'Needs your decision') : STATUS_LABEL[project.status]}</span>
          <span className="muted">{STAGE_INFO[project.stage].plain}</span>
        </div>
        {(project.status === 'running' || project.status === 'idle') && <TeamBoard project={project} small />}
        {(project.status === 'running' || project.status === 'idle') && <SelfRepairNote project={project} />}
        {(project.status === 'running' || project.status === 'idle') && <Working project={project} />}
        {project.status === 'awaiting_answers' && <Interview key={project.questions.length} project={project} onSubmit={(answers, finish) => act(() => api.answers(id, answers, finish))} />}
        {project.status === 'awaiting_approval' && project.gate && <GatePanel key={project.gate.id ?? `${project.gate.stage}${project.gate.ticketId ?? ''}${project.gate.title}`} project={project} onAsk={askAdvisor} onDecide={(d, f, sel, ch, more) => act(() => api.gate(id, d, f, sel, ch, more))} onExplain={() => act(() => api.explainGate(id))} />}
        {project.status === 'failed' && (
          <BlockedPanel project={project} busy={project.blocked?.status === 'thinking'} onAct={(messageId, option) => act(() => api.actOnAdvice(id, messageId, option))} onRetry={() => act(() => api.retry(id, ''))} onExplain={() => act(() => api.explainBlock(id))}>
            <p className="muted">Retrying continues from the last saved point: work that already finished is checked, not redone. If it keeps failing, switch on "Show technical details" and open the History tab to read the last run's log.</p>
            <label className="field">
              <span>Anything the team should know before it tries again? (optional)</span>
              <textarea rows={2} value={retryNote} onChange={(e) => setRetryNote(e.target.value)} placeholder="For example: the test is right, fix the product. Or: stop changing the test file." />
            </label>
            <button className="btn primary" onClick={() => act(() => api.retry(id, retryNote).then(() => setRetryNote('')))}>{retryNote.trim() ? 'Retry with this note' : 'Retry from here'}</button>
            {project.tickets.some((t) => t.status === 'blocked' && t.examples.length > 0) && <button className="btn" title="Use this when the test itself looks wrong or unreliable. The QA engineer, not the developer, checks and corrects the test; the specification is not changed. What you typed above is passed on as the reason." onClick={() => act(() => api.retry(id, retryNote, true).then(() => setRetryNote('')))}>The test looks wrong: have the QA engineer check it</button>}
            <button className="btn" onClick={() => askAdvisor('The team is blocked. Help me understand why, what my options are, and what you recommend.')}>Ask the advisor about this</button>
          </BlockedPanel>
        )}
        {project.status === 'done' && (
          <div>
            <h3>Finished</h3>
            <p><button type="button" className="btn primary" onClick={() => setTab('next')}>Ask for a change or publish it</button></p>
            <p>All tickets are merged into the <code>main</code> branch in the project folder. {project.security && `Security verdict: ${project.security.verdict}.`}</p>
            {project.retrospective && (
              <div className="retro">
                <h4>How this project went</h4>
                <p>{project.retrospective.summary}</p>
                {project.retrospective.outcomes && project.retrospective.outcomes.length > 0 && <><strong>Against what you said success means</strong><ul>{project.retrospective.outcomes.map((x) => <li key={x.statement}><strong>{x.met === 'yes' ? 'Met' : x.met === 'no' ? 'Not met' : 'Not known yet'}:</strong> {x.statement} <span className="muted">{x.evidence}</span></li>)}</ul></>}
                {project.retrospective.stuck.length > 0 && <><strong>Where it got stuck</strong><ul>{project.retrospective.stuck.map((x, i) => <li key={i}>{x.what} <span className="muted">Why: {x.why}{x.cost ? ` Cost: ${x.cost}` : ''}</span></li>)}</ul></>}
                {project.retrospective.nextTime.length > 0 && <><strong>Next time</strong><ul>{project.retrospective.nextTime.map((x) => <li key={x}>{x}</li>)}</ul></>}
                <details className="evidence">
                  <summary>What went well, and what moved things on</summary>
                  <ul>{[...project.retrospective.wentWell, ...project.retrospective.unblockedBy].map((x) => <li key={x}>{x}</li>)}</ul>
                </details>
                <p className="muted small">The full account, with the measured record it rests on, is in <code>docs/retrospective.md</code>.</p>
              </div>
            )}
          </div>
        )}
      </section>

      <SideCard project={project} onChanged={load} />

      <div className="tabs">
        {TABS.filter((t) => t.id !== 'next' || project.spec).map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} title={t.question} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
        <label className="tech-switch" title="Logs, commands, file paths and version codes. Off: plain language and pictures only.">
          <input type="checkbox" checked={technical} onChange={(e) => showTechnical(e.target.checked)} /> Show technical details
        </label>
      </div>
      <p className="tab-question muted small">{TABS.find((t) => t.id === tab)!.question}</p>

      {/* Overview: how far along is it, and is it good? */}
      {tab === 'overview' && <Scorecard project={project} />}
      {tab === 'overview' && <RealCard project={project} docs={docs} onChanged={load} />}
      {tab === 'overview' && <ProgressView project={project} />}
      {tab === 'overview' && project.environment && project.environment.problems.length > 0 && project.status !== 'done' && (
        <details className="banner warn env-note tech-only">
          <summary><strong>Some checks cannot run where the developers work.</strong> This is expected and handled: the harness runs every check itself afterwards.</summary>
          <ul>{project.environment.problems.map((e) => <li key={e.command}><code>{e.command}</code>: {e.reason}</li>)}</ul>
          <p className="small">Developers have been told, so they do not mistake this for a fault in the product. They work without seeing those results first, which can cost extra attempts.</p>
        </details>
      )}

      {/* Product: what will it do? */}
      {tab === 'product' && <ProductView project={project} onChanged={load} />}

      {/* How it is built: how is it put together? */}
      {tab === 'built' && <ArchitectureView project={project} onChanged={load} />}
      {tab === 'built' && <Tickets tickets={project.tickets} examples={project.examples} real={project.real} runs={project.runs} asking={[project.gate, ...(project.pendingGates ?? [])].filter((g) => g?.escalation && g.ticketId).map((g) => g!.ticketId!)} />}

      {/* History: what happened, and how much was I needed? Rarely opened things are folded. */}
      {tab === 'history' && <StepInCard project={project} />}
      {tab === 'history' && (
        <>
          <details className="fold"><summary>Every agent run ({project.runs.length})</summary><Activity id={id} runs={project.runs} /></details>
          <details className="fold"><summary>Where the time went</summary><WhereItWent project={project} /></details>
          <details className="fold"><summary>Lessons the team has learned ({project.lessons?.length ?? 0})</summary>{project.lessons?.length ? <LessonsCard project={project} onChanged={load} /> : <p className="muted">Nothing went wrong in a way worth writing down yet.</p>}</details>
          <details className="fold"><summary>The team, role by role</summary><p className="muted small">One card per role, with how often it ran and on which model.</p><TeamBoard project={project} /></details>
          <details className="fold"><summary>Project settings</summary><ChangeHosts project={project} onChanged={load} always /></details>
        </>
      )}

      {/* Files: where are the documents? */}
      {tab === 'files' && <Documents id={id} docs={docs} />}

      {/* Next version: what do I want next? */}
      {tab === 'next' && <RequestsCard project={project} onChanged={load} />}
      {tab === 'next' && project.status === 'done' && <PublishPanel project={project} onChanged={load} />}
    </div>
    {advisorOpen ? <AdvisorPanel project={project} onChanged={load} onClose={() => showAdvisor(false)} /> : <button type="button" className="advisor-tab" onClick={() => showAdvisor(true)}>Advisor</button>}
    </div>
    </GlossaryContext.Provider>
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

const TABS: { id: Tab; label: string; question: string }[] = [
  { id: 'overview', label: 'Overview', question: 'How far along is it, and is it good?' },
  { id: 'product', label: 'Product', question: 'What will it do?' },
  { id: 'built', label: 'How it is built', question: 'How is it put together, and what is the proof for each piece?' },
  { id: 'history', label: 'History', question: 'What happened, and how often was I needed?' },
  { id: 'files', label: 'Files', question: 'Where are the documents the team wrote?' },
  { id: 'next', label: 'Next version', question: 'What do I want changed or added?' },
];

function Working({ project }: { project: Project }) {
  const running = project.runs.filter((r) => r.status === 'running');
  if (project.waiting) {
    return (
      <div className="banner warn">
        <strong>Paused until {new Date(project.waiting.until).toLocaleString()}.</strong> {project.waiting.reason} The project will carry on by itself when an account is usable again, as long as the
        harness keeps running. See <a href="#/usage">Accounts &amp; usage</a>.
      </div>
    );
  }
  if (running.length === 0) return <Checking id={project.id} />;
  if (running.length === 1) {
    const run = running[0]!;
    return (
      <div>
        <p>
          <span className="spinner" /> <strong>{ROLE_INFO[run.role].title}</strong> is working ({run.agent}{run.profile ? `, ${run.profile}` : ''}{run.model ? `, ${run.model}` : ''})
          {run.ticketId && <> on ticket <strong>{run.ticketId}</strong></>}. This can take several minutes.
        </p>
        <Diary id={project.id} runId={run.id} live />
        <details className="tech tech-only"><summary className="muted small">Technical output</summary><LogView id={project.id} runId={run.id} live /></details>
      </div>
    );
  }
  return (
    <div>
      <p><span className="spinner" /> <strong>{running.length} agents</strong> are working at the same time. Open one to follow it.</p>
      <div className="agents">{running.map((run) => <AgentRun key={run.id} id={project.id} run={run} />)}</div>
    </div>
  );
}

const CHECK_WORDS: Record<string, string> = { install: 'installing what the project needs', typecheck: 'checking the code for type errors', lint: 'checking the code style', architecture: 'checking the architecture rules', test: 'running the unit tests', acceptance: 'running the acceptance tests (these use the product for real, so they are the slowest)' };

/** What the harness itself is doing when no agent is working: which of the project's checks is running, and for how long. */
function Checking({ id }: { id: string }) {
  const [state, setState] = useState<{ name: string; step: number; of: number; startedAt: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let live = true;
    const ask = () => api.checking(id).then((r) => { if (live) setState(r.checking); }).catch(() => undefined);
    ask();
    const poll = setInterval(ask, 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { live = false; clearInterval(poll); clearInterval(tick); };
  }, [id]);
  if (!state) return <p className="muted"><span className="spinner" /> Preparing the next step…</p>;
  const secs = Math.max(0, Math.round((now - new Date(state.startedAt).getTime()) / 1000));
  return (
    <div>
      <p><span className="spinner" /> <strong>No agent is working right now: the harness is running the project's own checks.</strong></p>
      <p className="muted">Check {state.step} of {state.of}: {CHECK_WORDS[state.name] ?? state.name}. Running for {secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`}. A check is stopped after 15 minutes if it has not finished.</p>
      {secs > 300 && <p className="muted small">This one is slow. A test that waits for something on a screen that never appears uses its whole waiting time before it fails, and several of those add up.</p>}
    </div>
  );
}

/** One row per agent working right now: who, on what, for how long, and its latest line of output. */
function AgentRun({ id, run }: { id: string; run: Run }) {
  const [last, setLast] = useState('');
  const diary = useDiary(id, run.id, true);
  const said = diary.at(-1);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const off = onServerEvent((e) => {
      if (e.type !== 'log' || e.runId !== run.id) return;
      const line = e.chunk.trim().split('\n').pop();
      if (line) setLast(line.slice(0, 200));
    });
    return () => { clearInterval(tick); off(); };
  }, [run.id]);
  const secs = Math.max(0, Math.round((now - new Date(run.startedAt).getTime()) / 1000));
  return (
    <details className="agent-run">
      <summary>
        <span className="spinner" />
        <span className="who">{ROLE_INFO[run.role].title}{run.label ? `: ${run.label}` : ''}</span>
        {run.ticketId && <span className="pill off">{run.ticketId}</span>}
        {run.tools?.includes('browser') && <span className="pill ok" title="The harness handed this agent a real browser for this run.">with a real browser</span>}
        <span className="muted small">{run.agent}{run.profile ? ` · ${run.profile}` : ''}{run.model ? ` · ${run.model}` : ''} · {secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`}</span>
        {said ? <span className={`last plain ${said.kind}`}><strong>{DIARY_WORDS[said.kind]}</strong> {said.text}</span> : <span className="last">{last}</span>}
      </summary>
      <DiaryList lines={diary} live />
      <Shots id={id} runId={run.id} shots={diary.shots} />
      <details className="tech tech-only" open={diary.length === 0}><summary className="muted small">Technical output</summary><LogView id={id} runId={run.id} live /></details>
    </details>
  );
}

function GatePanel({ project, onDecide, onExplain, onAsk }: { project: Project; onDecide: (decision: 'approve' | 'changes', feedback: string, selected?: string[], choices?: Record<string, IdeaDecision>, more?: { features?: string[]; better?: string[] }) => void; onExplain: () => void; onAsk: (question: string) => void }) {
  const gate = project.gate!;
  const explaining = project.runs.some((r) => r.task === 'explain' && r.status === 'running');
  const sorting = gate.stage === 'ideas' && project.ideas && !project.ideas.decided;
  const [fate, setFate] = useState<Record<string, IdeaDecision>>({});
  const mapping = gate.market && project.market && !project.market.decided;
  const [placed, setPlaced] = useState<Record<string, IdeaDecision>>({});
  const [better, setBetter] = useState<string[]>([]);
  const [mine, setMine] = useState<string[]>([]);
  const confirming = gate.vision && project.vision && !project.vision.confirmed;
  const [vision, setVision] = useState(project.vision?.draft ?? '');
  const unsorted = sorting ? project.ideas!.items.filter((i) => !fate[i.id]).length : 0;
  const choosing = gate.stage === 'improve' && !gate.ticketId && project.refactoring && !project.refactoring.decided;
  const [picked, setPicked] = useState<string[]>(() => (project.refactoring?.candidates ?? []).filter((c) => c.value === 'high' && c.risk !== 'high').map((c) => c.id));
  const toggle = (cid: string) => setPicked((p) => (p.includes(cid) ? p.filter((x) => x !== cid) : [...p, cid]));
  const [feedback, setFeedback] = useState('');
  const [asking, setAsking] = useState(false);
  const esc = gate.escalation;
  const questions = esc?.questions ?? [];
  // A request for information: every request of that kind, and older ones that only say so in words, get somewhere to type.
  const wantsInfo = esc?.kind === 'question' || questions.length > 0;
  const [answers, setAnswers] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const answerText = [...questions.map((q, i) => (answers[i]?.trim() ? `${q.question}\n${answers[i]!.trim()}` : '')), note.trim()].filter(Boolean).join('\n\n');
  const unanswered = questions.filter((_, i) => !answers[i]?.trim()).length;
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
      {gate.simple && (
        <div className="simple">
          <strong className="simple-head">In simpler words</strong>
          <Md>{gate.simple.explanation}</Md>
          {gate.simple.terms.length > 0 && <dl>{gate.simple.terms.map((t) => <div key={t.term}><dt>{t.term}</dt><dd>{t.meaning}</dd></div>)}</dl>}
          <p className="muted small">Written by an agent to help you read the message below. The message below is what you are deciding on.</p>
        </div>
      )}
      <Md>{readable(gate.summary)}</Md>
      <p className="explain-row">
        <button type="button" className="link" disabled={explaining} onClick={onExplain}>{explaining ? 'Writing a simpler explanation…' : gate.simple ? 'Explain it again' : 'Explain this more simply'}</button>
        <button type="button" className="link" onClick={() => onAsk(`I am being asked to decide on "${gate.title}". Help me understand it, tell me my options and what you recommend.`)}>Ask the advisor about this</button>
      </p>
      {mapping && (
        <>
          <Competitors market={project.market!} better={better} onBetter={(wid) => setBetter((b) => (b.includes(wid) ? b.filter((x) => x !== wid) : [...b, wid]))} />
          <FeatureMap market={project.market!} choices={placed} onChoose={(fid, d) => setPlaced((x) => ({ ...x, [fid]: d }))} />
          <OwnFeatures list={mine} onChange={setMine} />
          <MarketFindings market={project.market!} />
        </>
      )}
      {confirming && (
        <label className="field vision-edit">
          <span>What the analyst understood. Change any word that is not right.</span>
          <textarea rows={10} value={vision} onChange={(e) => setVision(e.target.value)} />
        </label>
      )}
      {gate.stage === 'plan' && <PlanView tickets={project.tickets} />}
      {esc && !asking && (
        <div className="ask">
          {questions.map((q, i) => (
            <label key={i} className="field">
              <span className="ask-q">{q.question}</span>
              {q.why && <small className="muted">Why it matters: {q.why}</small>}
              <input value={answers[i] ?? ''} placeholder={q.example ? `For example: ${q.example}` : ''} onChange={(e) => setAnswers((a) => { const next = [...a]; next[i] = e.target.value; return next; })} />
            </label>
          ))}
          <label className="field">
            <span className={questions.length ? '' : 'ask-q'}>{questions.length ? 'Anything else the developer should know (optional)' : wantsInfo ? 'Your answer' : 'A note or the information the developer asked for (optional)'}</span>
            <textarea rows={questions.length ? 2 : 3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={questions.length ? '' : 'Type what the developer needs here. It is passed on word for word, and kept for every later ticket.'} />
          </label>
          <p className="muted small">Never type a password or an API key here: answers are saved in the project's records.</p>
        </div>
      )}
      {ticket && esc && (
        <details className="evidence tech-only">
          <summary>Technical details of this ticket</summary>
          <StepStrip ticket={ticket} runs={project.runs} asking />
          <TicketDetail ticket={ticket} examples={project.examples} real={project.real} />
        </details>
      )}
      {ticket && !esc && <Pictures projectId={project.id} ticket={ticket} />}
      {ticket && !esc && <StepStrip ticket={ticket} runs={project.runs} />}
      {ticket && !esc && (
        <details className="evidence">
          <summary>Technical details: the ticket as written for developers, the files, the full review and the check results</summary>
          <TicketDetail ticket={ticket} examples={project.examples} real={project.real} />
        </details>
      )}
      {(gate.stage === 'verify' || gate.stage === 'security') && <Scorecard project={project} />}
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
      {sorting && (
        <div className="ideas">
          {project.ideas!.items.map((idea) => (
            <div key={idea.id} className={`idea ${fate[idea.id] ?? ''}`}>
              <div className="idea-text">
                <strong>{idea.title}</strong> <span className="pill off">{idea.effort} effort</span>
                <p>{idea.description}</p>
                <p className="muted small">Benefit: {idea.benefit}</p>
              </div>
              <div className="idea-choice" role="radiogroup" aria-label={idea.title}>
                {IDEA_DECISIONS.map((d) => (
                  <label key={d} className={fate[idea.id] === d ? 'on' : ''}>
                    <input type="radio" name={idea.id} checked={fate[idea.id] === d} onChange={() => setFate((f) => ({ ...f, [idea.id]: d }))} />
                    {d === 'now' ? 'Yes, implement now' : d === 'later' ? 'Yes, in a later version' : "Don't implement"}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <p className="muted small">Ideas you choose to implement now are discussed with you in a further round of questions, then written into the specification, which you approve after that. All three lists are kept in <code>docs/ideas.md</code>.</p>
        </div>
      )}
      {choosing && (
        <div className="iv-options">
          {project.refactoring!.candidates.map((c) => (
            <label key={c.id} className={`iv-opt refactor ${picked.includes(c.id) ? 'on' : ''}`}>
              <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
              <span className="iv-opt-text">
                <strong>{c.title}</strong>
                <span className="rf-line"><em>Today:</em> {c.problem}</span>
                <span className="rf-line"><em>Change:</em> {c.change}</span>
                <span className="rf-line"><em>Afterwards:</em> {c.benefit}</span>
                {c.before && c.after && c.before.length > 0 && c.after.length > 0 && (
                  <span className="rf-picture">
                    <span className="rf-side"><em>Today</em>{c.before.map((b) => <span key={b} className="rf-box">{b}</span>)}</span>
                    <span className="rf-arrow" aria-hidden="true">→</span>
                    <span className="rf-side"><em>Afterwards</em>{c.after.map((b) => <span key={b} className="rf-box after">{b}</span>)}</span>
                  </span>
                )}
              </span>
              <span className="rf-tags">{c.strength && <span className={`pill ${c.strength === 'strong' ? 'ok' : 'off'}`}>{c.strength === 'strong' ? 'Strong case' : c.strength === 'worth_exploring' ? 'Worth exploring' : 'Speculative'}</span>}<span className={`pill ${c.value === 'high' ? 'ok' : 'off'}`}>{c.value} value</span><span className={`pill ${c.risk === 'low' ? 'off' : c.risk === 'high' ? 'bad' : 'sev-medium'}`}>{c.risk} risk</span></span>
            </label>
          ))}
          <p className="muted small">At most four are carried out. Each becomes its own ticket, built by a developer and checked like any other; the acceptance tests cannot be edited and must still pass. One that cannot be made to pass is dropped and the code is left as it was.</p>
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
            <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> <span className="muted small">{f.source === 'pentest' ? 'penetration test' : f.source === 'scanner' ? 'scanner' : 'audit'}</span> {f.title} {f.file && <code>{f.file}</code>} {f.recommendation && <span className="muted">— {f.recommendation}</span>}{f.second && f.second.severity !== f.severity && <span className="small"> <span className={`pill sev-${f.second.severity}`}>a second model says {f.second.severity}</span> {f.second.why}</span>}</li>
          ))}
        </ul>
      )}
      {gate.stage === 'security' && project.readiness && project.readiness.findings.length > 0 && (
        <>
          <h4>Ready for real use?</h4>
          <ul className="findings">
            {project.readiness.findings.map((f, i) => (
              <li key={i}><span className={`pill ${f.severity === 'blocker' ? 'bad' : f.severity === 'major' ? 'sev-medium' : 'off'}`}>{f.severity}</span> {f.title} {f.fix && <span className="muted">— {f.fix}</span>}</li>
            ))}
          </ul>
        </>
      )}
      {gate.artifacts.map((path) => <ArtifactView key={path} id={project.id} path={path} />)}
      {asking && (
        <label className="field">
          <span>{wantsInfo ? 'Say what you do know, or how the team should proceed without it' : gate.escalation ? 'How should the team proceed instead?' : 'What should change?'}</span>
          <textarea rows={3} autoFocus value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={gate.escalation ? 'For example: keep the specification as it is and handle that case with an error.' : 'Describe it in plain words. The team will redo this step with your feedback.'} />
        </label>
      )}
      <div className="actions">
        {sorting && <button className="btn primary" disabled={unsorted > 0} onClick={() => onDecide('approve', '', undefined, fate)}>{unsorted > 0 ? `${unsorted} still to decide` : 'Confirm these decisions'}</button>}
        {mapping && <button className="btn primary" onClick={() => onDecide('approve', '', undefined, { ...Object.fromEntries(project.market!.features.map((f) => [f.id, f.suggested])), ...placed }, { features: mine, better })}>Confirm these choices</button>}
        {confirming && <button className="btn primary" disabled={vision.trim().length < 20} onClick={() => onDecide('approve', vision)}>{vision.trim() === (project.vision?.draft ?? '').trim() ? 'Yes, this is my vision' : 'Confirm my wording'}</button>}
        {!sorting && !mapping && !confirming && !asking && <button className="btn primary" disabled={wantsInfo && (unanswered > 0 || !answerText)} onClick={() => onDecide('approve', esc ? answerText : '', choosing ? picked : undefined)}>{choosing ? (picked.length ? `Carry out ${picked.length} selected` : 'Skip, change nothing') : wantsInfo ? (unanswered > 0 ? `${unanswered} still to answer` : 'Send my answer') : esc ? (note.trim() ? 'Approve and send this note' : 'Approve the request') : 'Approve and continue'}</button>}
        {!sorting && !asking && <button className="btn" onClick={() => setAsking(true)}>{choosing ? 'Ask for a different review' : wantsInfo ? 'I cannot answer this' : esc ? 'Decline' : 'Request changes'}</button>}
        {asking && <button className="btn primary" disabled={!feedback.trim()} onClick={() => onDecide('changes', feedback)}>{wantsInfo ? 'Send this instead' : gate.escalation ? 'Decline with this answer' : 'Send feedback'}</button>}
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
        {content === undefined ? <span className="muted">Loading…</span> : path.endsWith('.md') ? <Md>{content}</Md> : <pre>{content}</pre>}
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

function Tickets({ tickets, examples, real, runs, asking }: { tickets: Ticket[]; examples: Example[]; real: Project['real']; runs: Run[]; asking: string[] }) {
  const [view, setView] = useState<'board' | 'plan' | 'timeline'>('board');
  const [openId, setOpenId] = useState<string>();
  const open = tickets.find((t) => t.id === openId);
  if (tickets.length === 0) return <p className="muted">Tickets appear here after the planning stage.</p>;
  return (
    <div>
      <div className="segmented view-switch">
        {(['board', 'plan', 'timeline'] as const).map((v) => (
          <button key={v} className={view === v ? 'active' : ''} onClick={() => setView(v)}>{v === 'board' ? 'Board' : v === 'plan' ? 'Dependencies' : 'Timeline'}</button>
        ))}
      </div>
      {view === 'plan' && <PlanView tickets={tickets} />}
      {view === 'timeline' && <TimelineView runs={runs} />}
      {view === 'board' && (
        <div className="board">
          {COLUMNS.filter((c) => c !== 'blocked' || tickets.some((t) => t.status === 'blocked')).map((col) => (
            <div key={col} className="column">
              <h4>{TICKET_LABEL[col]} <span className="muted">{tickets.filter((t) => t.status === col).length}</span></h4>
              {tickets.filter((t) => t.status === col).map((t) => (
                <button key={t.id} type="button" className={`ticket ${openId === t.id ? 'open' : ''}`} aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? undefined : t.id)}>
                  <strong>{t.id}</strong> {t.title} <span className="pill off">{t.kind === 'refactor' ? 'refactoring' : t.discipline}</span>{t.sensitive && <span className="pill sev-medium">sensitive</span>}{t.hard && <span className="pill off" title="Marked as hard by the planner: built twice by different models, and the better build is kept.">built twice</span>}
                  {t.draft && t.status !== 'done' && !t.draft.merged && <span className="pill draft" title={t.draft.note ?? `Started before ${t.draft.on.join(', ')} was merged, on top of its checked work. Nothing of it reaches the main version before its turn.`}>{t.status === 'in_progress' ? `being drafted ahead of ${t.draft.on.join(', ')}` : t.draft.ready ? 'draft ready' : t.draft.early ? 'early draft, not checked yet' : t.draft.on.length ? 'draft started' : 'not drafted'}</span>}
                  {t.testsAhead && <span className="pill draft" title="A spare agent wrote this ticket's acceptance tests while other tickets were being built.">tests written ahead</span>}
                  {asking.includes(t.id) && <span className="pill sev-medium">has a question for you</span>}
                  <StepStrip ticket={t} runs={runs} asking={asking.includes(t.id)} />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      {view === 'board' && !open && <p className="muted small">Select a ticket to see its details.</p>}
      {view === 'board' && open && (
        <section className="card ticket-open">
          <div className="ticket-open-head">
            <h3>{open.id} · {open.title}</h3>
            <button type="button" className="link" onClick={() => setOpenId(undefined)}>Close</button>
          </div>
          <TicketDetail ticket={open} examples={examples} real={real} />
        </section>
      )}
    </div>
  );
}

function TicketDetail({ ticket, examples, real }: { ticket: Ticket; examples: Example[]; real: Project['real'] }) {
  const mine = examples.filter((e) => ticket.examples.includes(e.id));
  return (
    <div className="ticket-detail">
      <Md>{readable(ticket.description)}</Md>
      {(ticket.warnings ?? []).map((w) => <div key={w} className="banner warn">{w}</div>)}
      {ticket.standards && (
        <div className="muted small standards">
          <strong>How it is written.</strong> {ticket.standards.findings.filter((f) => f.severity === 'major').length === 0 ? 'A second reviewer checked it against the project\'s standards and found nothing that had to change.' : 'A second reviewer found that it does not follow the project\'s standards yet.'}
          {ticket.standards.findings.length > 0 && (
            <details>
              <summary>{ticket.standards.findings.length} note(s) for developers</summary>
              <ul>{ticket.standards.findings.map((f, i) => <li key={i}><span className={`pill ${f.severity === 'major' ? 'bad' : 'off'}`}>{f.severity === 'major' ? 'must change' : 'noted for later'}</span> {f.rule && <em>{f.rule}. </em>}{f.summary}{f.file && <> <code>{f.file}</code></>}</li>)}</ul>
            </details>
          )}
        </div>
      )}
      {ticket.notes && ticket.notes.length > 0 && (
        <details className="evidence tech-only">
          <summary>Notes the developers left for whoever works on this next ({ticket.notes.length})</summary>
          <p className="muted small">Each developer writes down what it did, what it ruled out and where it would look next. The next developer on this ticket, or on the same files, is handed these. They are the developer's own account, not checked by the harness.</p>
          {[...ticket.notes].reverse().map((n) => <div key={n.at} className="handoff-note"><span className="muted small">{new Date(n.at).toLocaleString()} · {ROLE_INFO[n.role].title}</span><Md>{n.text}</Md></div>)}
        </details>
      )}
      {ticket.mutation && ticket.mutation.tested > 0 && (
        <p className="muted small">
          <strong>Do the tests really test?</strong> {ticket.mutation.tested} small deliberate fault(s) were put into this ticket's code.{' '}
          {ticket.mutation.unnoticed.length === 0 ? `The tests caught every one${ticket.mutation.strengthened ? `, after being sharpened for ${ticket.mutation.strengthened}` : ''}.` : <>The tests did not notice {ticket.mutation.unnoticed.length}: {ticket.mutation.unnoticed.map((m) => <code key={`${m.file}:${m.line}`}>{m.file}:{m.line} ({m.change})</code>)}</>}
        </p>
      )}
      {ticket.rival && (
        <p className="muted small">
          <strong>Built twice, by {ticket.rival.a} and {ticket.rival.b}.</strong> Kept: the {ticket.rival.chosen.endsWith('A') ? 'first' : 'second'} build. {ticket.rival.why}
        </p>
      )}
      {ticket.diagnosis && (
        <div className="banner warn">
          <strong>When this ticket got stuck, an independent agent examined why ({ticket.diagnosis.cause === 'unknown' ? 'cause not established' : `cause: the ${ticket.diagnosis.cause}`}).</strong>
          <p>{ticket.diagnosis.explanation}</p>
          {ticket.diagnosis.suggestion && <p className="small">Suggested next step: {ticket.diagnosis.suggestion}</p>}
          {ticket.diagnosis.considered && ticket.diagnosis.considered.length > 0 && <details className="small"><summary>What else was considered and ruled out</summary><ul>{ticket.diagnosis.considered.map((c) => <li key={c}>{c}</li>)}</ul>{ticket.diagnosis.reproduce && <p>The command that shows the failure: <code>{ticket.diagnosis.reproduce}</code></p>}</details>}
          {ticket.diagnosis.disputed && <p className="small"><strong>Two models disagreed about this.</strong> {ticket.diagnosis.disputed}</p>}
        </div>
      )}
      <ProofCard ticket={ticket} examples={examples} real={real} />
      {ticket.allowedPaths.length > 0 && <div className="paths muted small tech-only"><span>May change:</span>{ticket.allowedPaths.map((p) => <code key={p}>{p}</code>)}</div>}
      {ticket.dependsOn.length > 0 && <p className="muted small">Depends on: {ticket.dependsOn.join(', ')}</p>}
      {ticket.checks && (
        <p>{ticket.checks.map((c) => <span key={c.name} className={`pill ${c.ok ? 'ok' : 'bad'}`} title={c.command}>{c.name}: {c.ok ? 'passed' : 'failed'}</span>)}</p>
      )}
      {ticket.review && (
        <div>
          <p><span className={`pill ${ticket.review.verdict === 'approve' ? 'ok' : 'bad'}`}>review: {ticket.review.verdict}</span></p>
          <Md>{readable(ticket.review.summary)}</Md>
          {ticket.review.findings.length > 0 && <ul className="findings">{ticket.review.findings.map((f, i) => <li key={i}><span className={`pill sev-${f.severity}`}>{f.severity}</span> {f.file && <code>{f.file}</code>} {f.summary}</li>)}</ul>}
          {ticket.secondReview && <p><span className={`pill ${ticket.secondReview.verdict === 'approve' ? 'ok' : 'bad'}`}>second review: {ticket.secondReview.verdict}</span> {ticket.secondReview.summary}</p>}
        </div>
      )}
      {(ticket.checks?.length || ticket.attemptLog?.length) ? (
        <details className="evidence tech-only">
          <summary>Evidence: commands run, results and attempts</summary>
          {ticket.evidence?.diffStat && <pre className="log short">{ticket.evidence.diffStat}</pre>}
          {(ticket.checks ?? []).map((c) => (
            <details key={c.name}>
              <summary><span className={`pill ${c.ok ? 'ok' : 'bad'}`}>{c.name}</span> <code>{c.command}</code> <span className="muted small">exit status {c.exitCode ?? (c.ok ? 0 : 'non-zero')}{c.sha ? ` · commit ${c.sha.slice(0, 8)}` : ''}</span></summary>
              <pre className="log short">{c.output || '(no output)'}</pre>
            </details>
          ))}
          {(ticket.attemptLog ?? []).length > 0 && (
            <ol className="attempts">
              {ticket.attemptLog!.map((a, i) => <li key={i}><strong>{a.task}</strong>: {a.outcome.replace('_', ' ')}. {a.error} <span className="muted small">{a.changed.length ? `${a.changed.length} file(s) changed` : 'no files changed'}</span></li>)}
            </ol>
          )}
        </details>
      ) : null}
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
        <td>{ROLE_INFO[run.role].title}{run.label ? `: ${run.label}` : ''}</td>
        <td>{run.task}{run.ticketId ? ` (${run.ticketId})` : ''}</td>
        <td>{run.agent}{run.profile ? ` (${run.profile})` : ''}{run.model ? ` · ${run.model}` : ''}</td>
        <td>{run.endedAt ? `${Math.round((new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000)}s` : '…'}</td>
        <td>{run.usage ? `${((run.usage.inputTokens ?? 0) + (run.usage.outputTokens ?? 0)).toLocaleString()}` : <span className="muted">n/a</span>}</td>
        <td><span className={`pill ${run.status === 'ok' ? 'ok' : run.status === 'error' ? 'bad' : 'off'}`}>{run.status}</span> {run.note && <span className="muted small">{run.note}</span>}{run.visits && run.visits.length > 0 && <span className="muted small run-visits"> Its browser, as the harness counted: {run.visits.map((v) => `${v.host}: ${v.pages} page(s) opened${v.walls ? `, ${v.walls} of them a sign-in page` : ''}${v.blocked ? `, ${v.blocked} change(s) stopped` : ''}${v.changes ? `, ${v.changes} change(s) sent with your permission` : ''}`).join('; ')}.</span>}</td>
        <td><button className="btn small" onClick={toggle}>{open ? 'Hide log' : 'Log'}</button></td>
      </tr>
      {open && <tr><td colSpan={8}><Diary id={id} runId={run.id} live={run.status === 'running'} /><LogView id={id} runId={run.id} live={run.status === 'running'} /></td></tr>}
    </>
  );
}

const DIARY_WORDS: Record<DiaryLine['kind'], string> = { try: 'Trying:', saw: 'Saw:', problem: 'Problem:' };

/** What an agent wrote, in plain words, about what it is trying and seeing. Asked for again every few seconds while it works. */
function useDiary(id: string, runId: string, live: boolean): DiaryLine[] & { shots?: string[] } {
  const [lines, setLines] = useState<DiaryLine[] & { shots?: string[] }>([]);
  useEffect(() => {
    let on = true;
    const ask = () => api.runDiary(id, runId).then((r) => { if (on) setLines(Object.assign([...r.diary], { shots: r.shots })); }).catch(() => undefined);
    ask();
    const poll = live ? setInterval(ask, 4000) : undefined;
    return () => { on = false; if (poll) clearInterval(poll); };
  }, [id, runId, live]);
  return lines;
}

function DiaryList({ lines, live }: { lines: DiaryLine[]; live: boolean }) {
  if (lines.length === 0) return live ? <p className="muted small diary-empty">Nothing in its diary yet. Testers write here, in plain words, what they are trying and what they see; other agents do not keep one.</p> : null;
  return (
    <div className="diary">
      <p className="muted small">In its own words: what it tried and what it saw{live ? ', newest last' : ''}.</p>
      <ol>{lines.map((l, i) => <li key={i} className={l.kind}><strong>{DIARY_WORDS[l.kind]}</strong> {l.text}</li>)}</ol>
    </div>
  );
}

/** The pictures an agent took with its browser, so the owner sees what it saw. */
function Shots({ id, runId, shots }: { id: string; runId: string; shots?: string[] }) {
  if (!shots?.length) return null;
  return (
    <div className="shots">
      <p className="muted small">What it saw in its browser ({shots.length} picture(s), newest last). Select one to see it full size.</p>
      <div className="shot-row">{shots.map((f) => <a key={f} href={`/api/projects/${id}/runs/${runId}/shots/${f}`} target="_blank" rel="noreferrer"><img src={`/api/projects/${id}/runs/${runId}/shots/${f}`} alt="A picture the agent took of its browser" loading="lazy" /></a>)}</div>
    </div>
  );
}

function Diary({ id, runId, live }: { id: string; runId: string; live: boolean }) {
  const lines = useDiary(id, runId, live);
  return <><DiaryList lines={lines} live={live} /><Shots id={id} runId={runId} shots={lines.shots} /></>;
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

/** Pictures of the real product, taken from the exact version that passed. */
function Pictures({ projectId, ticket }: { projectId: string; ticket: Ticket }) {
  if (!ticket.screens?.length) return null;
  const src = (f: string) => `/api/projects/${projectId}/screens/${encodeURIComponent(ticket.id)}/${encodeURIComponent(f)}`;
  return (
    <div className="pictures">
      <h4>What it looks like now</h4>
      <div className="picture-row">
        {ticket.screens.map((f) => (
          <a key={f} href={src(f)} target="_blank" rel="noreferrer" title="Open at full size">
            <img src={src(f)} alt={`The product: ${f.replace(/^\d+-/, '').replace(/\.\w+$/, '').replace(/[-_]/g, ' ')}`} loading="lazy" />
            <span>{f.replace(/^\d+-/, '').replace(/\.\w+$/, '').replace(/[-_]/g, ' ')}</span>
          </a>
        ))}
      </div>
      <p className="muted small">Taken by the harness from the version it checked, using made-up example data. Click a picture to see it at full size.</p>
    </div>
  );
}

