// Domain vocabulary shared by the server and the web UI.
// Keep this file free of imports so both sides can use it.

export const STAGES = ['discover', 'spec', 'architecture', 'plan', 'build', 'security', 'done'] as const;
export type StageId = (typeof STAGES)[number];

export const ROLES = ['analyst', 'architect', 'planner', 'implementer', 'reviewer', 'security'] as const;
export type RoleId = (typeof ROLES)[number];

export const AGENTS = ['claude', 'codex', 'gemini', 'opencode', 'mock'] as const;
export type AgentId = (typeof AGENTS)[number];

export const AUTONOMY_LEVELS = ['every_stage', 'key_decisions', 'autonomous'] as const;
export type Autonomy = (typeof AUTONOMY_LEVELS)[number];

export type TaskId =
  | 'questions'
  | 'brief'
  | 'spec'
  | 'architecture'
  | 'plan'
  | 'implement'
  | 'fix'
  | 'review'
  | 'security'
  | 'security_fix';

export type ProjectStatus =
  | 'idle' // ready for the engine to take the next step
  | 'running' // an agent or a check is working
  | 'awaiting_answers' // the product owner must answer questions
  | 'awaiting_approval' // the product owner must approve a gate
  | 'failed' // something went wrong; needs a retry
  | 'done';

export interface Question {
  id: string;
  question: string;
  why?: string;
  options?: string[];
  recommended?: string;
  answer?: string;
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
}

export interface CheckResult {
  name: string;
  command: string;
  ok: boolean;
  output: string;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  acceptance: string[];
  dependsOn: string[];
  module?: string;
  status: TicketStatus;
  attempts: number;
  feedback?: string;
  review?: Review;
  checks?: CheckResult[];
}

export interface SecurityFinding {
  severity: 'critical' | 'high' | 'medium' | 'low';
  title: string;
  file?: string;
  recommendation?: string;
  source: 'scanner' | 'agent';
}

export interface SecurityResult {
  verdict: 'pass' | 'fail';
  summary: string;
  findings: SecurityFinding[];
}

export interface Gate {
  stage: StageId;
  ticketId?: string;
  title: string;
  summary: string;
  artifacts: string[];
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
  feedback: Partial<Record<StageId, string>>;
  tickets: Ticket[];
  security?: SecurityResult;
  gate?: Gate;
  runs: Run[];
}

export interface RoleAssignment {
  agent: AgentId;
  model: string; // empty string = let the agent CLI use its own default model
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
}

export interface AgentStatus {
  id: AgentId;
  label: string;
  available: boolean;
  version?: string;
  hint: string;
}

export interface Meta {
  agents: AgentStatus[];
  settings: Settings;
  home: string;
  workspacesDir: string;
}

export type ServerEvent =
  | { type: 'project'; projectId: string }
  | { type: 'log'; projectId: string; runId: string; chunk: string };
