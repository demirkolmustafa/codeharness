import type { AgentConfig, AgentId, AgentStatus } from '../../shared/types.ts';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from './adapter.ts';
import { runProcess } from './process.ts';

type CliAgentId = Exclude<AgentId, 'mock'>;

interface CliSpec {
  label: string;
  defaultCommand: string;
  hint: string;
  /** Build the headless invocation. `pointer` is a one-line prompt that points at the instruction file. */
  build(pointer: string, model: string): { args: string[]; stdin?: string };
}

// Flags below were checked against each tool's own --help output:
// Claude Code 2.1.332, Codex CLI 0.172.0, Gemini CLI 0.71.1, OpenCode 1.19.6.
// CLIs change between releases. If one stops working, compare with `<tool> --help`
// and adjust here, or add flags per agent under Settings > extra arguments.
export const CLI_SPECS: Record<CliAgentId, CliSpec> = {
  claude: {
    label: 'Claude Code',
    defaultCommand: 'claude',
    hint: 'Install Claude Code and sign in by running `claude` once in a terminal.',
    build: (pointer, model) => ({
      args: [
        '-p',
        '--output-format', 'text',
        '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep',
        ...(model ? ['--model', model] : []),
      ],
      stdin: pointer,
    }),
  },
  codex: {
    label: 'OpenAI Codex',
    defaultCommand: 'codex',
    hint: 'Install the Codex CLI and sign in by running `codex` once in a terminal.',
    build: (pointer, model) => ({
      args: [
        'exec',
        '--sandbox', 'workspace-write',
        '--skip-git-repo-check',
        '--color', 'never',
        ...(model ? ['-m', model] : []),
        '-',
      ],
      stdin: pointer,
    }),
  },
  gemini: {
    label: 'Gemini CLI',
    defaultCommand: 'gemini',
    hint: 'Install the Gemini CLI and sign in by running `gemini` once in a terminal.',
    build: (pointer, model) => ({
      args: ['-p', pointer, '--approval-mode', 'yolo', '--skip-trust', '-o', 'text', ...(model ? ['-m', model] : [])],
    }),
  },
  opencode: {
    label: 'OpenCode',
    defaultCommand: 'opencode',
    hint: 'Install OpenCode, then run `opencode providers` to add API keys or a local model server. Model format: provider/model.',
    build: (pointer, model) => ({
      args: ['run', pointer, '--auto', ...(model ? ['-m', model] : [])],
    }),
  },
};

export function createCliAdapter(id: CliAgentId, config: AgentConfig): AgentAdapter {
  const spec = CLI_SPECS[id];
  const command = config.command || spec.defaultCommand;
  return {
    id,
    async detect(): Promise<AgentStatus> {
      const base = { id, label: spec.label, hint: spec.hint };
      try {
        const res = await runProcess(command, ['--version'], { cwd: process.cwd(), timeoutMs: 15000 });
        if (res.exitCode !== 0) return { ...base, available: false };
        return { ...base, available: true, version: res.output.trim().split('\n')[0]?.slice(0, 60) };
      } catch {
        return { ...base, available: false };
      }
    },
    async run(req: AgentRunRequest): Promise<AgentRunResult> {
      const pointer =
        `Read the file ${req.promptFile} in the current directory and carry out the instructions in it completely. ` +
        `Work only inside the current directory. Do not ask questions; make reasonable choices and finish the task.`;
      const built = spec.build(pointer, req.model);
      const res = await runProcess(command, [...built.args, ...config.extraArgs], {
        cwd: req.cwd,
        stdin: built.stdin,
        timeoutMs: req.timeoutMs,
        onOutput: req.onOutput,
      });
      return { exitCode: res.exitCode, timedOut: res.timedOut };
    },
  };
}
