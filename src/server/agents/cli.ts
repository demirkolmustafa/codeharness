import { readCodexLimits } from './codexLimits.ts';
import type { AgentConfig, AgentId, AgentStatus } from '../../shared/types.ts';
import type { AgentAdapter, AgentRunRequest, AgentRunResult, LimitInfo, McpServer } from './adapter.ts';
import type { Usage } from '../../shared/types.ts';
import { inspect } from './catalog.ts';
import { runProcess } from './process.ts';

type CliAgentId = Exclude<AgentId, 'mock'>;

interface CliSpec {
  label: string;
  defaultCommand: string;
  hint: string;
  /** Build the headless invocation. `pointer` is a one-line prompt that points at the instruction file. */
  /** `extra` are the owner's extra arguments, placed where this tool accepts options. */
  build(pointer: string, model: string, extra: string[], mcp?: McpServer[], web?: boolean): { args: string[]; stdin?: string };
  /** For tools with machine-readable output: turns it into a readable log, usage and limit data. */
  parser?: () => OutputParser;
}

interface OutputParser {
  feed(chunk: string): string;
  usage?: Usage;
  limit?: LimitInfo;
}

/**
 * `codex exec --json` prints one JSON object per line. The shapes used here
 * were captured from real runs of Codex 0.153.4 and 0.172.0 against a
 * stand-in model service: `item.started` / `item.completed` carry what the
 * agent says and the commands it runs, `turn.completed` carries token counts,
 * and `error` / `turn.failed` carry the reason a turn stopped. Anything not
 * recognised is shown as it came, so nothing is hidden by a newer version.
 */
export function codexParser(): OutputParser {
  let buffer = '';
  let lastError = '';
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text);
  /** The service's own error sometimes arrives as JSON inside the message. */
  const readable = (message: unknown): string => {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    try {
      const inner = JSON.parse(text)?.error?.message;
      return typeof inner === 'string' ? inner : text;
    } catch {
      return text;
    }
  };
  const parser: OutputParser = {
    feed(chunk) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      let out = '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let event: any;
        try {
          event = JSON.parse(line);
        } catch {
          out += `${line}\n`; // not JSON (a warning from the tool itself): show it as is
          continue;
        }
        if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
          out += `${line}\n`;
          continue;
        }
        const item = event.item;
        if (event.type === 'thread.started' || event.type === 'turn.started') continue;
        if (event.type === 'item.started' && item?.type === 'command_execution') out += `$ ${item.command}\n`;
        else if (event.type === 'item.started' || event.type === 'item.updated') continue;
        else if (event.type === 'item.completed' && item) {
          if (item.type === 'agent_message' || item.type === 'reasoning') out += `${item.text ?? ''}\n`;
          else if (item.type === 'command_execution') out += `${item.aggregated_output ? `${clip(String(item.aggregated_output).trimEnd(), 4000)}\n` : ''}${item.exit_code ? `[exit ${item.exit_code}]\n` : ''}`;
          else if (item.type === 'error') out += `[codex] ${readable(item.message)}\n`;
          else out += `> ${item.type} ${clip(JSON.stringify({ ...item, id: undefined, type: undefined }), 300)}\n`;
        } else if (event.type === 'turn.completed') {
          const u = event.usage ?? {};
          // Codex counts tokens for the whole run so far; the last figure is the total.
          parser.usage = { inputTokens: Number(u.input_tokens) || 0, outputTokens: Number(u.output_tokens) || 0 };
        } else if (event.type === 'error' || event.type === 'turn.failed') {
          const message = readable(event.type === 'error' ? event.message : event.error?.message);
          if (message !== lastError) out += `${message}\n`; // the same reason arrives twice
          lastError = message;
        } else out += `${clip(line, 300)}\n`;
      }
      return out;
    },
  };
  return parser;
}

/**
 * Claude Code's `stream-json` output is one JSON object per line. The field
 * names used here were observed from Claude Code 2.1.332: `assistant` lines
 * carry text and tool calls, `rate_limit_event` carries the usage window, and
 * the final `result` line carries token counts and a cost figure.
 */
function claudeParser(): OutputParser {
  let buffer = '';
  const parser: OutputParser = {
    feed(chunk) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      let out = '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let event: any;
        try {
          event = JSON.parse(line);
        } catch {
          out += `${line}\n`; // not JSON (for example an error message): show it as is
          continue;
        }
        if (event.type === 'assistant' && Array.isArray(event.message?.content)) {
          for (const part of event.message.content) {
            if (part.type === 'text' && part.text) out += `${part.text}\n`;
            if (part.type === 'tool_use') out += `> ${part.name} ${JSON.stringify(part.input ?? {}).slice(0, 160)}\n`;
          }
        } else if (event.type === 'rate_limit_event' && event.rate_limit_info) {
          const info = event.rate_limit_info;
          const window = info.unifiedWindows?.[info.rateLimitType];
          const windows: NonNullable<LimitInfo['windows']> = { ...parser.limit?.windows };
          for (const [name, w] of Object.entries<any>(info.unifiedWindows ?? {})) {
            if (typeof w?.utilization === 'number') windows[name] = { utilization: w.utilization, resetsAt: typeof w.resetsAt === 'number' ? new Date(w.resetsAt * 1000) : undefined, status: typeof w.status === 'string' ? w.status : undefined };
          }
          parser.limit = {
            // Any status that is not an "allowed" variant is treated as a stop. Only "allowed" has been observed.
            limited: typeof info.status === 'string' && !info.status.startsWith('allowed'),
            utilization: typeof window?.utilization === 'number' ? window.utilization : undefined,
            window: typeof info.rateLimitType === 'string' ? info.rateLimitType : undefined,
            resetsAt: typeof info.resetsAt === 'number' ? new Date(info.resetsAt * 1000) : undefined,
            windows,
          };
        } else if (event.type === 'result') {
          const u = event.usage ?? {};
          parser.usage = {
            inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
            outputTokens: u.output_tokens ?? 0,
            costUsd: typeof event.total_cost_usd === 'number' ? event.total_cost_usd : undefined,
          };
          if (event.is_error && typeof event.result === 'string') out += `${event.result}\n`;
        }
      }
      return out;
    },
  };
  return parser;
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
    build: (pointer, model, extra, mcp = [], web = false) => ({
      args: [
        ...extra,
        '-p',
        '--output-format', 'stream-json',
        '--verbose',
        '--permission-mode', 'acceptEdits',
        // Flags checked against `claude --help`: --mcp-config takes JSON files or strings; MCP tools are allowed by the rule mcp__<server>__*.
        // `timeout` on a server is Claude Code's own setting (read from its settings schema, 2.1.337): the longest one call to that server may take, in milliseconds.
        // In this mode a tool that is not listed is refused, so web search and page reading must be named for a research step to reach the internet.
        '--allowedTools', ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', ...(web ? ['WebSearch', 'WebFetch'] : []), ...mcp.map((m) => `mcp__${m.name}__*`)].join(','),
        ...(mcp.length ? ['--mcp-config', JSON.stringify({ mcpServers: Object.fromEntries(mcp.map((m) => [m.name, { command: m.command, args: m.args, env: m.env, ...(m.timeoutMs ? { timeout: m.timeoutMs } : {}) }])) })] : []),
        ...(mcp.some((m) => m.forbidden?.length) ? ['--disallowedTools', mcp.flatMap((m) => (m.forbidden ?? []).map((t) => `mcp__${m.name}__${t}`)).join(',')] : []),
        ...(model ? ['--model', model] : []),
      ],
      stdin: pointer,
    }),
    parser: claudeParser,
  },
  codex: {
    label: 'OpenAI Codex',
    defaultCommand: 'codex',
    hint: 'Install the Codex CLI and sign in by running `codex` once in a terminal.',
    build: (pointer, model, extra, mcp = [], web = false) => ({
      args: [
        // `codex --help`: "--search  Enable live web search". It is an option of codex itself, so it goes before `exec`; after it, Codex refuses it.
        ...(web ? ['--search'] : []),
        'exec',
        '--sandbox', 'workspace-write',
        '--skip-git-repo-check',
        '--color', 'never',
        '--json',
        // The shape Codex itself writes for `codex mcp add`: [mcp_servers.<name>] command, args, and an env table. Given per run with -c, so nothing is left in the owner's own configuration.
        ...mcp.flatMap((m) => ['-c', `mcp_servers.${m.name}.command=${JSON.stringify(m.command)}`, '-c', `mcp_servers.${m.name}.args=${JSON.stringify(m.args)}`, '-c', `mcp_servers.${m.name}.env={${Object.entries(m.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')}}`]),
        ...(model ? ['-m', model] : []),
        ...extra, // before the "-" that means "read the instructions from standard input"
        '-',
      ],
      stdin: pointer,
    }),
    parser: codexParser,
  },
  gemini: {
    label: 'Gemini CLI',
    defaultCommand: 'gemini',
    hint: 'Install the Gemini CLI and sign in by running `gemini` once in a terminal.',
    build: (pointer, model, extra) => ({
      args: ['-p', pointer, '--approval-mode', 'yolo', '--skip-trust', '-o', 'text', ...(model ? ['-m', model] : []), ...extra],
    }),
  },
  opencode: {
    label: 'OpenCode',
    defaultCommand: 'opencode',
    hint: 'Install OpenCode, then run `opencode providers` to add API keys or a local model server. Model format: provider/model.',
    build: (pointer, model, extra) => ({
      args: ['run', pointer, '--auto', ...(model ? ['-m', model] : []), ...extra],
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
        // Tools sometimes print warnings before their version; take the line that actually carries a version number.
        const lines = res.output.trim().split('\n').map((l) => l.trim()).filter(Boolean);
        const version = (lines.find((l) => /\d+\.\d+\.\d+/.test(l)) ?? lines[0] ?? '').slice(0, 60);
        return { ...base, available: true, version, ...(await inspect(id, command, version)) };
      } catch {
        return { ...base, available: false };
      }
    },
    async run(req: AgentRunRequest): Promise<AgentRunResult> {
      const pointer =
        `Read the file ${req.promptFile} in the current directory and carry out the instructions in it completely. ` +
        `Work only inside the current directory. Do not ask questions; make reasonable choices and finish the task.`;
      const built = spec.build(pointer, req.model, config.extraArgs, req.mcp, req.web);
      const parser = spec.parser?.();
      const res = await runProcess(command, built.args, {
        cwd: req.cwd,
        stdin: built.stdin,
        timeoutMs: req.timeoutMs,
        env: { ...(req.baseEnv ?? process.env), ...req.env },
        onStart: (pid) => req.onStart?.(pid, command),
        onOutput: parser ? (chunk) => { const text = parser.feed(chunk); if (text) req.onOutput(text); } : req.onOutput,
      });
      if (parser) { const rest = parser.feed('\n'); if (rest) req.onOutput(rest); }
      // Codex does not put its limits in its output; it is asked for them separately. This uses none of the allowance.
      let limit = parser?.limit;
      if (id === 'codex' && !res.timedOut) limit = (await readCodexLimits(command, { ...(req.baseEnv ?? process.env), ...req.env })).limits ?? limit;
      return { exitCode: res.exitCode, timedOut: res.timedOut, usage: parser?.usage, limit };
    },
  };
}
