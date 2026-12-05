import type { AgentId, AgentStatus, TaskId, Ticket, Usage } from '../../shared/types.ts';

/** Everything an agent needs to perform one task in a workspace. */
/** A tool server the agent is handed for one run, in the form every coding tool understands. */
export interface McpServer {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Tools of this server the agent must not be given. */
  forbidden?: string[];
  /** How long one call to this server may take, where it must wait for a person. */
  timeoutMs?: number;
}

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
  /** Let the agent search the web and read pages in this run. Given to research steps only. */
  web?: boolean;
  /** Tool servers to hand the agent for this run. An agent that cannot take them ignores them; the harness only passes them to those that can. */
  mcp?: McpServer[];
  /** Ask the owner for permission to change something on a real site, and wait for the answer. Real coding tools are handed a tool for this; the simulated agent calls it directly. */
  askOwner?: (input: { site: string; action: string; why: string }) => Promise<{ status: string; note?: string }>;
  /** The question the guard on a real agent's browser puts to the harness before it lets a change out to a site. The simulated agent's pretend browser asks it the same way, so the same answer is enforced. */
  mayChange?: (request: { host: string; method: string; path: string }) => boolean;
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
