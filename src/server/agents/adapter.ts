import type { AgentId, AgentStatus, TaskId, Ticket, Usage } from '../../shared/types.ts';

/** Everything an agent needs to perform one task in a workspace. */
export interface AgentRunRequest {
  cwd: string;
  /** Path of the full instruction file, relative to cwd. */
  promptFile: string;
  task: TaskId;
  model: string;
  timeoutMs: number;
  /** Extra environment variables from the account profile. */
  env: Record<string, string>;
  /** The base environment to start from, already stripped of unrelated credentials. Defaults to the harness's own. */
  baseEnv?: NodeJS.ProcessEnv;
  /** Called with the tool's process id once it has started. */
  onStart?: (pid: number, command: string) => void;
  onOutput: (chunk: string) => void;
  /** Structured context. Real agents read the prompt file; the mock agent uses this. */
  ctx: { projectName: string; idea: string; ticket?: Ticket; answers?: string[]; outputFile?: string; round?: number; persona?: string };
}

export interface LimitInfo {
  /** True when the tool itself reported that the account may not continue. */
  limited: boolean;
  utilization?: number;
  window?: string;
  resetsAt?: Date;
  windows?: Record<string, { utilization: number; resetsAt?: Date; status?: string }>;
  plan?: string;
  resetCredits?: number;
}

export interface AgentRunResult {
  exitCode: number;
  timedOut: boolean;
  usage?: Usage;
  limit?: LimitInfo;
}

/**
 * The single seam between the harness and whatever writes the code.
 * Adding a new coding agent means implementing this interface, nothing else.
 */
export interface AgentAdapter {
  id: AgentId;
  detect(): Promise<AgentStatus>;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}
