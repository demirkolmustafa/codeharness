import type { ToolId, ToolSettings } from './tools.ts';
// Domain vocabulary shared by the server and the web UI.
// Keep this file free of imports so both sides can use it.

export const STAGES = ['discover', 'spec', 'ideas', 'architecture', 'plan', 'build', 'improve', 'verify', 'security', 'document', 'done'] as const;
export type StageId = (typeof STAGES)[number];

export const ROLES = [
  'analyst',
  'ux_designer',
  'architect',
  'planner',
  'tester',
  'backend',
  'frontend',
  'devops',
  'reviewer',
  'persona_tester',
  'ux_tester',
  'security',
  'pentester',
  'writer',
  'advisor',
] as const;
export type RoleId = (typeof ROLES)[number];

export const AGENTS = ['claude', 'codex', 'gemini', 'opencode', 'mock'] as const;
export type AgentId = (typeof AGENTS)[number];

/**
 * How agents phrase their working commentary. Anything the product owner reads
 * or answers is always written in plain language, whatever this is set to.
 */
export const VOICES = ['normal', 'caveman', 'ultracave'] as const;
export type Voice = (typeof VOICES)[number];

export const AUTONOMY_LEVELS = ['every_stage', 'key_decisions', 'autonomous'] as const;
export type Autonomy = (typeof AUTONOMY_LEVELS)[number];

export type TaskId =
  | 'questions'
  | 'brief'
  | 'spec_business'
  | 'spec_risk'
  | 'spec_feasibility'
  | 'spec_questions'
  | 'spec'
  | 'spec_amend'
  | 'ideas'
  | 'idea_questions'
  | 'acceptance'
  | 'ux_design'
  | 'architecture'
  | 'plan'
  | 'implement'
  | 'arch_review'
  | 'refactor'
  | 'fix'
  | 'review'
  | 'persona_test'
  | 'ux_test'
  | 'verify_fix'
  | 'security'
  | 'pentest'
  | 'security_fix'
  | 'docs_write'
  | 'docs_check'
  | 'explain'
  | 'pr_fix'
  | 'advise'
  | 'diagnose'
  | 'preflight'
  | 'env_check'
  | 'readiness'
  | 'retrospective'
  | 'council_voice'
  | 'arch_map'
  | 'ux_screens'
  | 'compare'
  | 'severity_check'
  | 'threat_model'
  | 'premortem'
  | 'vision'
  | 'outside'
  | 'real_look'
  | 'live_check'
  | 'market_products'
  | 'market_opensource'
  | 'market_practice'
  | 'side_tasks'
  | 'side_suggest'
  | 'polish'
  | 'blocked_report'
  | 'change_triage'
  | 'change_spec'
  | 'change_design'
  | 'change_plan'
  | 'acceptance_repair'
  | 'review_standards'
  | 'research'
  | 'interface_design';

export type ProjectStatus =
  | 'idle' // ready for the engine to take the next step
  | 'running' // an agent or a check is working
  | 'awaiting_answers' // the product owner must answer questions
  | 'awaiting_approval' // the product owner must approve a gate
  | 'failed' // something went wrong; needs a retry
  | 'done';

export interface Question {
  id: string;
  /** A few words naming the decision, shown as the heading. */
  title?: string;
  /** Background the owner needs before the question makes sense. */
  context?: string;
  /** The question itself, one sentence. */
  question: string;
  why?: string;
  options?: string[];
  /** More than one of the options can be true at once, so the owner may tick several. */
  multiple?: boolean;
  recommended?: string;
  answer?: string;
  /** Which round of the interview this was asked in, and at which stage. */
  round: number;
  stage: 'discover' | 'spec' | 'ideas' | 'build' | 'change';
  /** The request this question belongs to, when it was asked about a change to a finished product. */
  request?: string;
}

/** One key example of required behaviour. The set of examples is the contract for "done". */
export interface Example {
  id: string;
  story: string;
  title: string;
  given: string;
  when: string;
  then: string;
}

/** A request from an agent for a decision only the product owner may take. */
export interface Escalation {
  /** `question`: the agent needs information only the product owner has, not permission. */
  kind: 'spec_change' | 'new_dependency' | 'new_service' | 'blocked' | 'question' | 'test_wrong';
  reason: string;
  proposal: string;
  /** What exactly the owner should supply, one item per answer box. */
  questions?: { question: string; why?: string; example?: string }[];
  /** Files or folders the agent asks to be allowed to change. Granted only if the owner approves. */
  paths?: string[];
}

export const DISCIPLINES = ['backend', 'frontend', 'devops'] as const;
export type Discipline = (typeof DISCIPLINES)[number];

/** Something a persona tester or the UX tester found while using the finished product. */
export interface TestFinding {
  severity: 'blocker' | 'major' | 'minor';
  title: string;
  detail?: string;
  /** Which kind of developer should fix it. */
  area: Discipline;
  /** Who found it: a persona name, or "UX tester". */
  source: string;
}

export const AUDIENCES = ['end_user', 'administrator', 'developer'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** The guides written for the people who will use, run and maintain the product. */
export interface Documentation {
  verdict: 'pass' | 'fail';
  guides: { audience: Audience; file: string; applicable: boolean; summary: string }[];
  /** What the checker actually followed step by step, and what it could only read. */
  exercised: string;
  /** Places where following a guide did not work or did not match the product. */
  findings: { severity: 'blocker' | 'major' | 'minor'; title: string; detail?: string }[];
}

export interface Verification {
  verdict: 'pass' | 'fail';
  /** One line per tester: what they actually exercised, and what they could only read. */
  coverage: { tester: string; applicable: boolean; summary: string; exercised: string }[];
  findings: TestFinding[];
}

export type TicketStatus = 'todo' | 'in_progress' | 'awaiting_approval' | 'done' | 'blocked';

export interface ReviewFinding {
  severity: 'blocker' | 'major' | 'minor';
  file?: string;
  summary: string;
}

export interface Review {
  verdict: 'approve' | 'changes';
  summary: string;
  findings: ReviewFinding[];
  /** The same review for a product owner who does not read code: short points, no identifiers. */
  forOwner?: { adds: string[]; checked: string[]; toKnow: string[] };
  /** Structural improvements the reviewer noticed that are outside this ticket. Fed to the architecture review. */
  improvements?: string[];
}

/** The second half of a review: is the change written the way this project writes code? */
export interface StandardsReview {
  summary: string;
  findings: { kind: 'standard' | 'smell'; severity: 'major' | 'minor'; file?: string; rule?: string; summary: string }[];
}

/** One way the product's core module could be designed, from a designer told to pull in one direction. */
export interface DesignOption {
  direction: string;
  module: string;
  purpose: string;
  interface: string;
  usage: string;
  hides: string;
  dependencies: string;
  strengths: string[];
  costs: string[];
  forOwner: string;
}

export const IDEA_DECISIONS = ['now', 'later', 'no'] as const;
export type IdeaDecision = (typeof IDEA_DECISIONS)[number];

/** Something the product could also do, suggested after the specification was drafted. The owner decides its fate. */
export interface Idea {
  id: string;
  title: string;
  /** What it is, in a sentence or two. */
  description: string;
  /** Who gains what. */
  benefit: string;
  /** Roughly how much it adds to the work. */
  effort: 'small' | 'medium' | 'large';
  decision?: IdeaDecision;
}

export interface Ideas {
  items: Idea[];
  /** True once the owner has sorted every idea. */
  decided: boolean;
  /** True once the chosen ideas have been written into the specification. */
  merged?: boolean;
}

/** One proposed change to the structure of the code that must leave its behaviour exactly as it is. */
export interface RefactorCandidate {
  id: string;
  title: string;
  /** What is awkward about the code today. */
  problem: string;
  /** What would be changed. */
  change: string;
  /** What gets easier afterwards. */
  benefit: string;
  value: 'high' | 'medium' | 'low';
  risk: 'low' | 'medium' | 'high';
  /** How sure the architect is that it is worth doing. */
  strength?: 'strong' | 'worth_exploring' | 'speculative';
  /** The parts involved today and afterwards, one per line, for a side-by-side picture. */
  before?: string[];
  after?: string[];
  discipline: Discipline;
  allowedPaths: string[];
  status: 'proposed' | 'selected' | 'done' | 'not_selected' | 'abandoned';
  /** Why it was abandoned, if it was. */
  note?: string;
}

export interface Refactoring {
  summary: string;
  candidates: RefactorCandidate[];
  /** True once it is settled which candidates to carry out. */
  decided: boolean;
}

export interface CheckResult {
  name: string;
  command: string;
  ok: boolean;
  output: string;
  /** The exact commit this result is about. A result says nothing about any other commit. */
  sha?: string;
  /** The command's exit status; 0 means success. */
  exitCode?: number;
}

/** What was seen in the acceptance test output for one example. */
export interface ExampleEvidence {
  state: 'passed' | 'failed' | 'not_seen';
  /** The line of test output that named this example. */
  line?: string;
}

/** Which revisions a ticket's passing checks were run on. */
export interface TicketEvidence {
  baseSha: string;
  candidateSha: string;
  verifiedAt: string;
  /** Summary of what the ticket changed, from git. */
  diffStat?: string;
}

/** What happened in one attempt at a ticket. The history a fresh agent session is handed, and what the owner sees when a ticket is stuck. */
export interface Attempt {
  n: number;
  at: string;
  task: string;
  outcome: 'accepted' | 'checks_failed' | 'review_changes' | 'no_changes';
  /** The checks that failed, by name, with the command that was run. */
  failed: { name: string; command: string; exitCode?: number }[];
  /** A short statement of what went wrong. */
  error: string;
  /** Fingerprint of the code after the attempt; equal fingerprints mean nothing changed. */
  tree: string;
  /** Files changed since the previous attempt. */
  changed: string[];
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  acceptance: string[];
  dependsOn: string[];
  module?: string;
  /** Ids of the examples this ticket must make pass. */
  examples: string[];
  /** Path prefixes the developer agent may change for this ticket. */
  allowedPaths: string[];
  /** Touches login, permissions, payments or personal data. */
  sensitive: boolean;
  /** Which kind of developer builds this ticket. */
  discipline: Discipline;
  /** A refactor ticket changes structure only; behaviour must stay exactly the same. */
  /** `polish`: puts the owner's own decisions (name, colours, wording) in place of the placeholders the team built with. */
  kind?: 'feature' | 'refactor' | 'polish';
  status: TicketStatus;
  attempts: number;
  acceptanceWritten?: boolean;
  /**
   * Work done on this ticket before the tickets it depends on were merged.
   * `on`: the dependencies it was built on top of. `ready`: the draft passed its checks and review.
   * `reviewedTree`: the exact content that was reviewed, so an unchanged draft is not reviewed twice.
   */
  draft?: { on: string[]; at: string; ready?: boolean; reviewedTree?: string; merged?: boolean; note?: string; /** Started while its dependencies were still being built, so it has not been checked against their code. */ early?: boolean };
  /** The acceptance tests were written before the ticket's turn came. */
  testsAhead?: boolean;
  /** What an independent agent found when this ticket got stuck. Made once per ticket. */
  diagnosis?: Diagnosis;
  /** Why this ticket's acceptance tests have to be written again, for the QA engineer who will do it. */
  testProblem?: string;
  /** The commit that holds this ticket's acceptance tests and nothing of its implementation: where an eval of it starts. */
  testsSha?: string;
  warnings?: string[];
  feedback?: string;
  review?: Review;
  /** The planner judged this ticket hard enough to have it built twice, by different models, and keep the better. */
  hard?: boolean;
  /** A spot check of the tests: small deliberate faults were put into this ticket's code to see whether any test noticed. */
  mutation?: { tested: number; unnoticed: { file: string; line: number; change: string }[]; strengthened?: number; at: string };
  /** How the choice between the two builds of a hard ticket went. */
  rival?: { chosen: 'A' | 'B' | 'only A' | 'only B'; why: string; a?: string; b?: string };
  /** Pictures of the real product taken when this ticket passed, by file name. */
  screens?: string[];
  /** For sensitive tickets: the verdict of a second, independent reviewer. Both must pass. */
  secondReview?: Review;
  /** Notes developers left on this ticket for whoever works on it, or on the same code, next. Newest last. */
  notes?: HandoffNote[];
  /** The request this ticket was planned for, if it was not part of the first version. */
  request?: string;
  /** What the standards reviewer said about how the change is written. */
  standards?: StandardsReview;
  checks?: CheckResult[];
  evidence?: TicketEvidence;
  exampleResults?: Record<string, ExampleEvidence>;
  /** Fingerprint of the last failure, to notice when a repair changes nothing. */
  lastFailure?: string;
  attemptLog?: Attempt[];
}

export interface SecurityFinding {
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  file?: string;
  recommendation?: string;
  source: 'scanner' | 'agent' | 'pentest';
  /** What a second, independent model rated this, and why, for findings serious enough to stop the project. */
  second?: { severity: 'critical' | 'high' | 'medium' | 'low'; why: string };
}

export interface SecurityResult {
  verdict: 'pass' | 'fail';
  summary: string;
  findings: SecurityFinding[];
}

export interface Gate {
  /** Set when the approval is first saved. Tells one approval from the next, whatever else happens meanwhile. */
  id?: string;
  stage: StageId;
  ticketId?: string;
  title: string;
  summary: string;
  artifacts: string[];
  /** Why this stop happened regardless of the autonomy level. */
  reasons?: string[];
  escalation?: Escalation;
  /** Set when this stop is for the owner to sort the features found on the market. */
  market?: boolean;
  /** Set when this stop asks the owner to confirm or correct what the analyst understood. */
  vision?: boolean;
  /** Set when this approval is about how a request changes the specification, before any ticket for it is planned. */
  change?: string;
  /** The same message rewritten in simpler words, when the owner asked for that. */
  simple?: { explanation: string; terms: { term: string; meaning: string }[] };
}

export const STUCK_CAUSES = ['product', 'test', 'specification', 'environment', 'plan', 'unknown'] as const;
export type StuckCause = (typeof STUCK_CAUSES)[number];
export interface Diagnosis {
  cause: StuckCause;
  /** A second model saw it differently; this is what it said. */
  disputed?: string;
  /** For the owner, in plain words. */
  explanation: string;
  /** For developers: what was observed. */
  evidence: string;
  /** The one command that shows the failure, if one was found. */
  reproduce?: string;
  /** Other causes that were considered, and what ruled each out. */
  considered?: string[];
  suggestion: string;
  at: string;
}

/** Something the team learned the hard way on this project. Given to every later developer and QA engineer. */
export interface Lesson {
  id: string;
  text: string;
  /** Where it came from, in a few words. */
  source: string;
  at: string;
}

export const LAYERS = ['people', 'screens', 'logic', 'data', 'outside'] as const;
export type Layer = (typeof LAYERS)[number];

/** The architecture as a picture: boxes in five rows, what passes between them, and one action walked through. */
export interface ArchMap {
  title?: string;
  nodes: { id: string; name: string; layer: Layer; does: string; why?: string; holds?: string; paths: string[] }[];
  links: { from: string; to: string; label?: string }[];
  decisions: { title: string; node?: string; chose: string; rejected?: string; cost?: string; lockIn?: string }[];
  walkthroughs: { example?: string; title: string; steps: { node: string; text: string }[] }[];
  at: string;
}

export const ELEMENT_TYPES = ['heading', 'text', 'input', 'button', 'toggle', 'choice', 'list', 'image', 'badge', 'nav', 'message'] as const;
/** Sketches of the product's screens and how a person moves between them. */
export interface ScreenSketches {
  applicable: boolean;
  screens: { id: string; name: string; purpose?: string; elements: { type: (typeof ELEMENT_TYPES)[number]; label: string; note?: string; primary?: boolean }[] }[];
  flows: { from: string; to: string; action?: string }[];
  at: string;
}

/** One measurable sign that the product is doing its job. */
export interface Outcome {
  id: string;
  statement: string;
  /** How it is measured, in plain words. */
  measure: string;
  /** The examples that prove it, where a test can; empty when a person has to judge it. */
  examples: string[];
}

export interface Retrospective {
  summary: string;
  /** How the finished product did against what the owner said success means. */
  outcomes?: { statement: string; met: 'yes' | 'no' | 'unknown'; evidence: string }[];
  wentWell: string[];
  stuck: { what: string; why: string; cost?: string }[];
  unblockedBy: string[];
  nextTime: string[];
  at: string;
}

export const ADVICE_ACTIONS = ['approve', 'decline', 'retry', 'rewrite_tests', 'spec_change', 'none'] as const;
export type AdviceAction = (typeof ADVICE_ACTIONS)[number];

/** One choice the advisor lays out. Pressing its button carries out `action`; nothing happens before that. */
export interface AdvisorOption {
  title: string;
  explanation: string;
  recommended?: boolean;
  action: AdviceAction;
  /** The instruction passed to the team if the owner chooses this. */
  note?: string;
  /** In a report on blocked work: what the team does next, what it costs, what could go wrong, and whether the advisor verified it. */
  next?: string;
  cost?: string;
  risk?: string;
  sure?: 'checked' | 'inferred';
}

/** Why the team is blocked and what can be done, written for the owner in place of an error log. */
export interface Blocked {
  at: string;
  /** Where it stopped: the stage, and the ticket if one is stuck. */
  stage: StageId;
  ticketId?: string;
  /** What the harness itself knows, shown at once. */
  headline: string;
  /** The lines of check output that name what failed. */
  failing: string[];
  check?: string;
  /** The work was cut off by a restart of the harness; nothing failed. */
  interrupted?: boolean;
  /** `thinking` while the advisor reads; `ready` with a report; `none` if no report could be written. */
  status: 'thinking' | 'ready' | 'none';
  why?: string;
  checked?: string[];
  unsure?: string;
  /** The advisor's message that carries the choices; their buttons act through it. */
  messageId?: string;
  /** What the team already tried by itself for this block, before stopping for the owner. */
  tried?: { title: string; at: string }[];
}

export interface AdvisorMessage {
  id: string;
  from: 'owner' | 'advisor';
  text: string;
  at: string;
  options?: AdvisorOption[];
  /** The state of the project the options were written for. They cannot be used once it has moved on. */
  stateKey?: string;
  /** Which option the owner pressed. */
  chosen?: number;
  /** The separate viewpoints the advisor heard before answering, when the owner asked for them. */
  voices?: { voice: string; position: string; wouldChoose: string; risk: string }[];
  /** The advisor could not answer; `text` says why. */
  failed?: boolean;
}

export const DRAFT_TIMINGS = ['off', 'checked', 'early'] as const;
export type DraftTiming = (typeof DRAFT_TIMINGS)[number];

export const PR_REACTIONS = ['off', 'observe', 'auto'] as const;
export type PrReaction = (typeof PR_REACTIONS)[number];

export interface Publish {
  /** owner/name on github.com */
  repo: string;
  branch: string;
  base: string;
  prNumber?: number;
  prUrl?: string;
  pushedSha?: string;
  checkedAt?: string;
  state?: 'open' | 'merged' | 'closed';
  /** GitHub's own summary of the reviews, where it gives one. */
  decision?: string;
  checks?: { name: string; state: 'passed' | 'failed' | 'running'; url?: string }[];
  /** Comments and reviews on the pull request. Only the owner's own are ever acted on. */
  comments?: { key: string; author: string; body: string; at: string; mine: boolean }[];
  /** Failures and comments that were already dealt with or declined. */
  handled?: string[];
  /** What the harness would do now, waiting for the owner unless it is allowed to act alone. */
  proposal?: { key: string; summary: string; problem: string };
  /** What the harness did, or would have done, on its own initiative. */
  log?: { at: string; mode: 'observed' | 'done' | 'failed'; text: string }[];
}

export interface Run {
  id: string;
  role: RoleId;
  task: TaskId;
  agent: AgentId;
  model?: string;
  ticketId?: string;
  startedAt: string;
  endedAt?: string;
  status: 'running' | 'ok' | 'error';
  note?: string;
  /** Paths the harness reverted because the task was not allowed to change them. */
  reverted?: string[];
  /** Operating-system process id and program of the agent, to find it again after a crash. */
  pid?: number;
  command?: string;
  /** What distinguishes this run from others of the same kind, such as the persona being played. */
  label?: string;
  /** Which account profile ran this, if not the default. */
  profile?: string;
  usage?: Usage;
  /** The run was allowed to search the web and read pages. */
  web?: boolean;
  /** The tools this run was handed, beyond files and commands. */
  tools?: ToolId[];
  /** Pictures the agent took with its browser, newest last. */
  shots?: string[];
  /** What the agent said it was trying and what it saw, in plain words, as it went. */
  diary?: DiaryLine[];
  /** Where its browser really went, counted by the browser tool the harness started, not reported by the agent. */
  visits?: RunVisit[];
}

/** What similar products do, found before the specification is written, and how the owner sorted their features. */
export interface Market {
  at: string;
  /** False when a researcher could not reach the internet, so nothing below was verified. */
  checked: boolean;
  notes: string[];
  products: { name: string; url?: string; what: string; who?: string; pricing?: string; strengths: string[]; weaknesses: string[] }[];
  /** Weaknesses of similar products that the owner said theirs should do better. */
  better?: { product: string; text: string }[];
  /** `own`: a feature the owner added themselves, which no product in the research has. */
  features: { id: string; name: string; what: string; prevalence: 'standard' | 'common' | 'rare' | 'own'; products: string[]; suggested: IdeaDecision; why?: string; decision?: IdeaDecision }[];
  differ?: string;
  pricing?: string;
  complaints: { text: string; about?: string; source?: string; decision?: string }[];
  practices: { text: string; source?: string; decision?: string }[];
  reusable: { name: string; url?: string; does: string; licence?: string; maintained?: string; caution?: string }[];
  /** True once the owner has sorted the features (or there were none to sort). */
  decided: boolean;
}

export const SIDE_KINDS = ['name', 'look', 'words', 'prepare'] as const;
/** Something only the owner can decide or prepare, which they can do while the team builds. */
export interface SideItem {
  id: string;
  kind: (typeof SIDE_KINDS)[number];
  title: string;
  ask: string;
  why?: string;
  /** What the team uses until the owner decides. */
  placeholder?: string;
  /** For something to prepare: where to get it and what to bring back. */
  where?: string;
  suggestible: boolean;
  suggestions?: { value: string; note?: string; swatches?: string[]; svg?: string }[];
  /** An agent is writing suggestions for this item right now. */
  suggesting?: boolean;
  status: 'open' | 'answered' | 'skipped';
  answer?: string;
  /** The picture that goes with the answer, when the owner picked a drawing. */
  svg?: string;
  swatches?: string[];
  answeredAt?: string;
  /** How the decision reaches the product: the ticket that applies it, or the request made for a later version. */
  appliedBy?: string;
}

export interface SideTasks {
  at: string;
  items: SideItem[];
  /** The ticket that put the decisions into the product before testing, once it has been planned. */
  polish?: string;
}

export const REQUEST_KINDS = ['fault', 'new'] as const;
/** Something the owner asks of a product that is already built: a fault to put right, or something new. */
export interface ChangeRequest {
  id: string;
  kind: (typeof REQUEST_KINDS)[number];
  text: string;
  addedAt: string;
  status: 'waiting' | 'active' | 'done';
  /** Where an active request is before building starts. Once its tickets are planned, the ordinary stages take over. */
  phase?: 'triage' | 'questions' | 'specify' | 'design' | 'plan';
  size?: 'small' | 'large';
  /** One plain sentence: what will be different for a user. */
  summary?: string;
  /** The examples as they were before this request, to show what it changed. */
  before?: Example[];
  examples?: { added: string[]; changed: string[]; removed: string[] };
  tickets?: string[];
  feedback?: string;
  startedAt?: string;
  finishedAt?: string;
  /** The version of the product this request produced. */
  version?: number;
}

/** What a browser handed to an agent did on one site during one run. Counted by the harness's own guard on that browser. */
export interface RunVisit {
  host: string;
  /** Pages that opened. */
  pages: number;
  /** Of those, how many looked like a sign-in page from their address. */
  walls: number;
  /** Requests that would have changed something there and were stopped. */
  blocked: number;
  /** Requests that changed something there, sent while the owner's permission was open. */
  changes: number;
}

/** Somewhere outside this computer that the product works with: a site it reads or acts on, or a service it calls. */
export interface RealPlace {
  id: string;
  kind: 'site' | 'service';
  name: string;
  /** The site's name, such as example.com. Empty for a service nobody opens in a browser. */
  host: string;
  /** What the product does there, in one plain sentence. */
  what: string;
  /** A person has to be signed in there to see what the product needs. */
  signIn: boolean;
  /** Addresses worth opening, the most telling first. */
  pages: string[];
  /** The approved examples that depend on it. */
  examples: string[];
  /** Names of the keys needed to use it for real. */
  keys: string[];
  by: 'team' | 'owner';
  /** The owner's choice: look at it before building, and check the finished product on it. */
  check: boolean;
}

/** A key the product needs to use something outside for real. Only its name is kept here; the value lives in the project's own locked file. */
export interface RealKey {
  name: string;
  what: string;
  /** How the owner gets one, as short numbered steps. */
  how: string;
}

/** What one visit to one real place showed. */
export interface RealResult {
  id: string;
  /** The tester says it got there and saw what the product needs. */
  reached: boolean;
  /** Why it was not reached, or not checked. */
  why?: string;
  /** What the tester saw, in plain words. */
  saw: string;
  signedIn?: boolean;
  /** First look: where the real thing differs from what the design assumed. */
  surprises?: string[];
  /** First look: what a developer needs to know to build against it. */
  notes?: string;
  /** Check of the finished product. */
  result?: 'works' | 'partly' | 'fails';
  examples?: { id: string; result: 'worked' | 'failed' | 'not_tried'; note?: string }[];
  /** Counted by the harness's guard on the browser, not reported by the tester. */
  pages: number;
  walls: number;
  blocked: number;
}

/** One time the team went to the real places: before building, or with the finished product. */
export interface RealVisit {
  at: string;
  runId?: string;
  /** False when nobody could go, with the reason. */
  ran: boolean;
  why?: string;
  summary?: string;
  places: RealResult[];
  /** What does not work on the real thing, from a check the owner asked for. During testing these go to the developers with the other findings. */
  findings?: { severity: 'blocker' | 'major' | 'minor'; title: string; detail?: string; area: Discipline }[];
}

export interface RealWorld {
  at: string;
  /** False when the team could not work out the list, so an empty list below does not mean the product needs nothing. */
  listed: boolean;
  /** Which architecture and examples the list was made from, so it is made again when they change. */
  basis?: string;
  places: RealPlace[];
  keys: RealKey[];
  /** The first look, before anything is built, so the team builds against what is really there. */
  look?: RealVisit;
  /** The finished product, tried on the real thing. */
  live?: RealVisit;
  /** Something the owner asked for is running right now: making the list, looking, or checking the finished product. */
  running?: 'list' | 'look' | 'live';
  /** Why the last thing the owner asked for here could not be done. */
  failed?: string;
}

/** An agent asked the owner, in the moment, to let it change something on a real site. */
export interface Approval {
  id: string;
  at: string;
  runId: string;
  role: RoleId;
  task: TaskId;
  /** The site it wants to change something on. */
  site: string;
  /** What it wants to do and why, in the agent's own words. */
  action: string;
  why: string;
  /** `once`: allowed for a few minutes. `project`: the site was unlocked for the project. `missed`: the owner did not answer in time. */
  status: 'pending' | 'once' | 'project' | 'no' | 'missed';
  decidedAt?: string;
  note?: string;
  /** Until when the agent waits for an answer, and for how many minutes "allow this step" would stay open. */
  waitsUntil?: string;
  minutes?: number;
  /** When a one-time permission ends. */
  until?: string;
  /** What the browser really sent to that site while the permission was open. Recorded by the guard, not by the agent. */
  sent?: { at: string; method: string; path: string }[];
}

export const STEP_IN_KINDS = ['approval', 'questions', 'asked', 'stopped', 'blocked'] as const;
/** One stretch of time in which the project could not go on without its owner. */
export interface Wait {
  kind: 'awaiting_approval' | 'awaiting_answers' | 'failed';
  from: string;
  to?: string;
  /**
   * Why the owner was needed. Planned: `approval` (a stage or ticket they chose to sign off) and `questions`
   * (the interview). Unplanned: `asked` (the team stopped to ask), `stopped` (the harness would not decide
   * alone, for example a failed security audit), `blocked` (the work failed and had to be restarted).
   */
  why?: (typeof STEP_IN_KINDS)[number];
  /** A few words on what it was about. */
  what?: string;
  ticketId?: string;
  gateId?: string;
  /** What the owner did with an approval. */
  outcome?: 'approved' | 'changes';
  /** The team got out of this block by itself; the owner was not needed. */
  self?: boolean;
}

/** What an agent left for whoever works on the same thing next: its own account of what it did, ruled out and would try. */
export interface HandoffNote {
  at: string;
  role: RoleId;
  task: TaskId;
  /** The ticket it was written on, or the stage for a repair outside any ticket. */
  ticketId?: string;
  stage?: StageId;
  text: string;
}

export interface DiaryLine {
  kind: 'try' | 'saw' | 'problem';
  text: string;
}

export interface Project {
  id: string;
  name: string;
  idea: string;
  autonomy: Autonomy;
  demo: boolean;
  workspace: string;
  createdAt: string;
  stage: StageId;
  status: ProjectStatus;
  error?: string;
  questions: Question[];
  /** Progress of the interviews. An interview ends when the agent has nothing left to ask, or you say so. */
  clarify: { discoverDone?: boolean; specDraftsDone?: boolean; specDone?: boolean; ideasDone?: boolean; discoverStopped?: boolean; specStopped?: boolean; ideasStopped?: boolean };
  feedback: Partial<Record<StageId, string>>;
  examples: Example[];
  /** Set when the specification is approved. Later changes need the product owner. */
  spec?: { version: number; hash: string };
  pendingAmendment?: { ticketId: string; proposal: string };
  lessons?: Lesson[];
  /** When the project was waiting: for the owner, or blocked. Used to show where the time went. */
  waits?: Wait[];
  /** The most likely ways this project could go badly, found before building, each with the cheapest fix. */
  premortem?: { risks: { title: string; why: string; likelihood: 'likely' | 'possible'; harm: string; fix: string; where?: string }[]; at: string };
  /** What the owner said would show the product is working, and how each is checked. */
  outcomes?: Outcome[];
  /** How the product could be attacked or misused, and what must stop it. Written before anything is built. */
  threats?: { assets: string[]; threats: { id: string; title: string; who?: string; how?: string; harm?: string; severity: 'critical' | 'high' | 'medium' | 'low'; protection: string }[]; at: string };
  /** The architecture drawn as a picture, for the owner. */
  archMap?: ArchMap;
  /** Sketches of the screens, for the owner. */
  sketches?: ScreenSketches;
  /** How the project went, written when it finished. */
  retrospective?: Retrospective;
  /** Questions asked before building, so the build does not stop for them later. */
  preflight?: { asked: number; recorded?: boolean };
  /** Whether the project's checks can run where the developers work. */
  environment?: { checkedAt: string; summary: string; problems: { command: string; reason: string; kind: string }[] };
  /** The owner's conversation with their advisor about this project. */
  advisor?: AdvisorMessage[];
  /** The pull request this project was published as, and what happened to it since. */
  publish?: Publish;
  /** What the product owner told a developer during the build. Given to every developer afterwards, so nobody has to ask twice. */
  ownerAnswers?: { ticketId: string; asked: string; answer: string }[];
  tickets: Ticket[];
  integration?: CheckResult[];
  ideas?: Ideas;
  /** Acceptance test files written by the QA engineer. Developers may never change these. */
  protectedTests?: string[];
  refactoring?: Refactoring;
  /** The owner's own list of things to decide or prepare while the team builds. */
  side?: SideTasks;
  /** Notes left by developers who repaired things outside any ticket: during testing, after the security check, after a pull request. */
  repairNotes?: HandoffNote[];
  blocked?: Blocked;
  /** Blocks the team already tried to get out of by itself, so it does not try twice. Cleared when the owner acts. */
  autoTried?: { key: string; title: string; at: string }[];
  /** Every time the team got itself out of a block, for the owner to see afterwards. */
  selfRepairs?: { at: string; stage: StageId; ticketId?: string; title: string; headline: string }[];
  /** Sites other than this computer where agents with a browser may change things, because the owner unlocked them for this project. */
  changeHosts?: string[];
  /** The real sites and services this product depends on, and what was seen there. */
  real?: RealWorld;
  /** Every time an agent asked to change something on a real site, and what the owner said. */
  approvals?: Approval[];
  market?: Market;
  /** The owner said this product has no competitors worth looking at, so the market research is skipped. */
  skipMarket?: boolean;
  /** What the analyst understood the owner to want, said back to them. `text` is what the owner confirmed, in their own wording. */
  vision?: { draft: string; text?: string; confirmed: boolean; note?: string };
  /** What the owner said when sending the market research back to be done again. */
  marketNote?: string;
  /** What the owner has asked for since the first version, in the order it will be built. */
  requests?: ChangeRequest[];
  /** The version of the product: 1 when first finished, one more with each request built. */
  version?: number;
  /** Acceptance tests the QA engineer brought back in line with their examples after a late repair changed the product. Shown to the owner. */
  testRepairs?: { at: string; summary: string; changed: { test: string; example?: string; why: string }[] }[];
  /** What the owner said when asking for another try while no ticket was stuck. Given to whoever repairs the checks. */
  repairNote?: string;
  /** Facts looked up before the design was fixed, with where each came from. */
  research?: { checked: boolean; findings: { question: string; answer: string; source?: string }[]; at: string };
  /** The core module, designed several ways before the architect chose. `chosen` counts from 1; 0 means a combination. */
  designs?: { options: DesignOption[]; chosen?: number; why?: string; at: string };
  verification?: Verification;
  documentation?: Documentation;
  /** Checkpoints inside long stages, so an interrupted stage resumes instead of starting over. */
  progress?: {
    /** Content fingerprints (git tree ids) of states whose checks passed. */
    verifiedTrees?: string[];
    testing?: { tree: string; reports: Record<string, unknown> };
    audit?: { tree: string; result: unknown };
    readiness?: unknown;
  };
  security?: SecurityResult;
  /** Would the product survive an ordinary bad day with real users? */
  readiness?: { verdict: 'ready' | 'not_ready'; summary: string; findings: { severity: 'blocker' | 'major' | 'minor'; title: string; detail?: string; fix?: string }[] };
  gate?: Gate;
  /** Set while the project is paused waiting for an account's usage limit to reset. */
  waiting?: { until: string; reason: string };
  /** Approvals waiting behind the current one, when several tickets finished together. */
  pendingGates?: Gate[];
  runs: Run[];
}

export interface RoleAssignment {
  agent: AgentId;
  model: string; // empty string = let the agent CLI use its own default model
  /** Id of an account profile, or empty for the agent's default sign-in. */
  profile?: string;
}

/** What one agent run consumed, where the agent tool reports it. */
export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  /** As reported by the tool. On a subscription this is an estimate, not a charge. */
  costUsd?: number;
}

/**
 * A named sign-in for an agent tool. Environment variables point the tool at a
 * separate configuration folder, so each profile keeps its own login.
 */
export interface Profile {
  id: string;
  label: string;
  agent: AgentId;
  env: Record<string, string>;
}

/** Running totals and limit status for one account (agent + profile). */
export interface AccountState {
  key: string;
  agent: AgentId;
  profile: string;
  runs: number;
  seconds: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Share of the usage window consumed (0 to 1), where the tool reports it. */
  utilization?: number;
  window?: string;
  resetsAt?: string;
  /** The harness will not use this account before this time. */
  limitedUntil?: string;
  /** Limits that stop one model family only (for example Claude's weekly Opus limit): family -> resting until. Other models on the account keep working. */
  modelLimits?: Record<string, string>;
  lastLimitAt?: string;
  /** Every usage window the tool reported (for example a weekly one), by the tool's own name for it. */
  windows?: Record<string, UsageWindow>;
  /** When limit data was last received from the tool. */
  checkedAt?: string;
  /** The subscription plan, where the tool reports it. */
  plan?: string;
  /** Limit resets this account could spend, where the tool reports them. The harness never spends one. */
  resetCredits?: number;
  /** Consumption per calendar day (YYYY-MM-DD), most recent 30 days. */
  daily?: Record<string, { runs: number; seconds: number; tokens: number; costUsd: number }>;
  /** Display name: the profile label, or "Default sign-in". */
  label?: string;
}

export interface UsageWindow {
  utilization: number;
  resetsAt?: string;
  status?: string;
}

export interface AgentConfig {
  command: string;
  extraArgs: string[];
}

export interface Settings {
  roles: Record<RoleId, RoleAssignment>;
  agents: Record<Exclude<AgentId, 'mock'>, AgentConfig>;
  maxFixAttempts: number;
  runTimeoutMinutes: number;
  /** Per tool: which model to use for each tier of work. Used by the recommended setup. */
  tiers?: Partial<Record<AgentId, TierModels>>;
  /** Style of the agents' working commentary. */
  agentVoice: Voice;
  /** Let Codex reach the network from inside its own sandbox, so it can run tests that open a local port or a browser. */
  codexSandboxNetwork?: boolean;
  /** Abilities beyond files and commands that chosen roles are handed, such as a real browser. */
  tools?: ToolSettings;
  /** When the team is blocked, have the advisor explain why and lay out the choices without being asked. */
  blockedReports?: boolean;
  /** Let the team carry out the advisor's recommendation once by itself, when that changes nothing the owner approved. */
  selfRepair?: boolean;
  /** After the interview, say back to the owner what was understood, for them to confirm or edit. */
  confirmVision?: boolean;
  /** Find the real sites and services a product depends on, look at them before building, and try the finished product on them. */
  realChecks?: boolean;
  /** Let the research steps search the web and read pages. Without it they can only report from memory. */
  webResearch?: boolean;
  /** While the team builds, give the owner a list of things only they can decide or prepare. */
  sideTasks?: boolean;
  /** Look at similar products, open-source projects and user complaints before the specification is written. */
  marketResearch?: boolean;
  /** Two separate reviews per ticket: one against the specification, one against the project's standards. */
  twoPartReview?: boolean;
  /** Look up current documentation before the design is fixed. */
  research?: boolean;
  /** Design the core module three different ways and let the architect choose. */
  designTwice?: boolean;
  /** After a ticket passes, put small deliberate faults into its code to see whether the tests notice. */
  mutationTesting?: boolean;
  /** Developers start on the cheapest model set for their tool and move to stronger ones only when an attempt fails. Needs the three tiers to be filled in for that tool. */
  modelCascade?: boolean;
  /** Judgments that stop the project for the owner are asked of a second model first. */
  secondOpinions?: boolean;
  /** When a ticket may be drafted before the tickets it depends on are merged: never, once they have passed their checks, or as soon as they start being built. */
  draftTiming?: DraftTiming;
  /** After a project is published as a pull request: may the harness act on failed checks and the owner's comments by itself? `observe` only records what it would do. */
  prReaction?: PrReaction;
  /** Withhold unrelated credentials (cloud, source hosting, SSH agent, databases) from agents and test commands. */
  shieldCredentials: boolean;
  /** Names of environment variables to pass through even when shielding is on. */
  passThroughEnv: string[];
  /** How many agents may work at the same time within one project. 1 = one after another. */
  parallelAgents: number;
  /** Upper bound on interview rounds per stage, so questioning cannot go on forever. */
  maxQuestionRounds: number;
  profiles: Profile[];
  /** Per role: accounts to switch to, in order, when the one above hits its usage limit. */
  fallbacks: Record<RoleId, RoleAssignment[]>;
  /** Move to another interchangeable account once one has used this share of a usage window (0.5 to 1). */
  switchThreshold: number;
  /** Among interchangeable accounts, use first the one whose allowance resets soonest, since unused allowance is lost at the reset. */
  preferSoonestReset: boolean;
  /** When every account for a role is resting, wait for the earliest reset and carry on, instead of stopping. */
  waitForReset: boolean;
  /** The longest the harness will wait for a reset before stopping and asking. */
  maxWaitHours: number;
  /** How long to avoid an account after a limit, when the tool does not say when it resets. */
  limitCooldownMinutes: number;
}

export interface ModelOption {
  id: string;
  /** The tool's own one-line description of the model, where it gives one. */
  description?: string;
}

export const TIERS = ['strong', 'balanced', 'fast'] as const;
export type Tier = (typeof TIERS)[number];
/** Which model of a tool to use for demanding, everyday and high-volume work. Empty = the tool's default. */
export type TierModels = Record<Tier, string>;

export interface AgentStatus {
  id: AgentId;
  label: string;
  available: boolean;
  version?: string;
  hint: string;
  /** Options the harness passes that this installed version does not list in its help. Empty = compatible. */
  missingFlags?: string[];
  /** Newest published version, if it could be looked up and is newer than the installed one. */
  newerVersion?: string;
  /** How to update this tool. */
  updateCommand?: string;
  /** Something about this installation that will make runs fail, in plain words. */
  warning?: string;
  /** Models this installed tool reports, for the model dropdowns. */
  models?: ModelOption[];
  /** A first guess at this tool's model per tier, from its own model list. */
  suggestedTiers?: TierModels;
}

export interface Meta {
  agents: AgentStatus[];
  accounts: AccountState[];
  settings: Settings;
  home: string;
  workspacesDir: string;
}

export type ServerEvent =
  | { type: 'project'; projectId: string }
  | { type: 'log'; projectId: string; runId: string; chunk: string }
  | { type: 'accounts' }
  | { type: 'evals' };
