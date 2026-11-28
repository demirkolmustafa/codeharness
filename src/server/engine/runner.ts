import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import type { Project, RoleId, Run, TaskId, Ticket } from '../../shared/types.ts';
import { assignmentFor, getAdapter, getSettings } from '../agents/registry.ts';
import { emit } from '../core/events.ts';
import { appendRunLog, saveProject } from '../core/store.ts';
import { enforcePathRule, type PathRule } from './git.ts';
import { buildPrompt } from './playbook.ts';

let counter = 0;
const newRunId = () => `r${Date.now().toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}`;

/** What each task is allowed to change in the workspace. */
const PATH_RULES: Record<TaskId, PathRule> = {
  questions: { allow: [] },
  plan: { allow: [] },
  review: { allow: [] },
  brief: { allow: ['docs/'] },
  spec: { allow: ['docs/'] },
  security: { allow: ['docs/'] },
  architecture: {},
  implement: { deny: ['.harness/'] },
  fix: { deny: ['.harness/'] },
  security_fix: { deny: ['.harness/'] },
};

export interface AgentJob {
  role: RoleId;
  task: TaskId;
  vars?: Record<string, string>;
  ticket?: Ticket;
  /** Workspace-relative file the agent must write its structured result to. */
  outputFile?: string;
}

export function persist(project: Project): void {
  saveProject(project);
  emit({ type: 'project', projectId: project.id });
}

/** Run one agent on one task, recording the run and enforcing the task's path rule. */
export async function runAgent(project: Project, job: AgentJob): Promise<Run> {
  const settings = getSettings();
  const assignment = assignmentFor(job.role, project.demo, settings);
  const adapter = getAdapter(assignment.agent, settings);
  const run: Run = {
    id: newRunId(),
    role: job.role,
    task: job.task,
    agent: assignment.agent,
    model: assignment.model || undefined,
    ticketId: job.ticket?.id,
    startedAt: new Date().toISOString(),
    status: 'running',
  };
  project.runs.push(run);
  persist(project);

  const log = (chunk: string) => {
    appendRunLog(project.id, run.id, chunk);
    emit({ type: 'log', projectId: project.id, runId: run.id, chunk });
  };

  const tmpDir = path.join(project.workspace, '.harness', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const promptFile = `.harness/tmp/prompt-${run.id}.md`;
  const vars = { projectName: project.name, idea: project.idea, outputFile: job.outputFile ?? '', ...job.vars };
  fs.writeFileSync(path.join(project.workspace, promptFile), buildPrompt(job.role, job.task, vars));
  if (job.outputFile) fs.rmSync(path.join(project.workspace, job.outputFile), { force: true });

  try {
    const result = await adapter.run({
      cwd: project.workspace,
      promptFile,
      task: job.task,
      model: assignment.model,
      timeoutMs: settings.runTimeoutMinutes * 60_000,
      onOutput: log,
      ctx: { projectName: project.name, idea: project.idea, ticket: job.ticket, outputFile: job.outputFile },
    });
    if (result.timedOut) throw new Error(`The ${adapter.id} agent ran longer than ${settings.runTimeoutMinutes} minutes and was stopped.`);
    if (result.exitCode !== 0) throw new Error(`The ${adapter.id} agent exited with an error (code ${result.exitCode}). Open the run log for details.`);
    const reverted = await enforcePathRule(project.workspace, PATH_RULES[job.task]);
    if (reverted.length > 0) {
      run.note = `Reverted changes outside this task's permitted paths: ${reverted.join(', ')}`;
      log(`\n[harness] ${run.note}\n`);
    }
    run.status = 'ok';
    return run;
  } catch (err) {
    run.status = 'error';
    run.note = err instanceof Error ? err.message : String(err);
    log(`\n[harness] ${run.note}\n`);
    throw err;
  } finally {
    run.endedAt = new Date().toISOString();
    persist(project);
  }
}

/** Run an agent that must produce a JSON file, and validate it. One retry on bad output. */
export async function runAgentForJson<T>(project: Project, job: AgentJob & { outputFile: string }, schema: z.ZodType<T>): Promise<T> {
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    await runAgent(project, job);
    const file = path.join(project.workspace, job.outputFile);
    try {
      const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (parsed.success) return parsed.data;
      lastError = parsed.error.message;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(`The ${job.role} agent did not produce a valid ${job.outputFile} after two tries: ${lastError.slice(0, 500)}`);
}
