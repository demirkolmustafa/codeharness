import type { AgentId, AgentStatus, TaskId, Ticket } from '../../shared/types.ts';

/** Everything an agent needs to perform one task in a workspace. */
export interface AgentRunRequest {
  cwd: string;
  /** Path of the full instruction file, relative to cwd. */
  promptFile: string;
  task: TaskId;
  model: string;
  timeoutMs: number;
  onOutput: (chunk: string) => void;
  /** Structured context. Real agents read the prompt file; the mock agent uses this. */
  ctx: { projectName: string; idea: string; ticket?: Ticket; outputFile?: string };
}

export interface AgentRunResult {
  exitCode: number;
  timedOut: boolean;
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
