import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { LimitInfo } from './adapter.ts';
import { readCodexLimits } from './codexLimits.ts';

// Claude Code can be asked for the account's plan limits without running a
// model: started in its headless mode, it answers a `get_usage` request with
// the plan and, for every usage window, how full it is and when it resets.
// Claude Code describes the request as being for callers "such as a usage
// meter" and marks it experimental. The request and the shape of the answer
// were read from Claude Code's own program text and tried against versions
// 2.1.323 and 2.1.332.

interface Window {
  utilization?: unknown;
  resets_at?: unknown;
}
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** Turn the tool's answer into the harness's own picture of an account's limits. Exported for tests. */
export function parseClaudeUsage(response: unknown): { limits?: LimitInfo; error?: string } {
  const r = response as { subscription_type?: unknown; rate_limits_available?: unknown; rate_limits?: (Record<string, unknown> & { model_scoped?: unknown }) | null } | undefined;
  if (!r || typeof r !== 'object') return { error: 'Claude Code answered in a form this version of the harness does not understand.' };
  if (r.rate_limits_available !== true || !r.rate_limits) return { error: 'This Claude account has no plan limits to report. That is the case when it is signed in with an API key or a cloud provider, or not signed in at all.' };
  const windows: NonNullable<LimitInfo['windows']> = {};
  const add = (name: string, w: Window | null | undefined) => {
    if (!w || typeof w.utilization !== 'number') return;
    const at = typeof w.resets_at === 'string' ? new Date(w.resets_at) : undefined;
    windows[name] = { utilization: Math.max(0, w.utilization) / 100, resetsAt: at && !Number.isNaN(at.getTime()) ? at : undefined };
  };
  for (const name of ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_oauth_apps']) add(name, r.rate_limits[name] as Window | null | undefined);
  // Weekly windows for single models that the fixed names above do not cover.
  if (Array.isArray(r.rate_limits.model_scoped)) {
    for (const m of r.rate_limits.model_scoped as (Window & { display_name?: unknown })[]) {
      const name = typeof m?.display_name === 'string' ? slug(m.display_name) : '';
      if (name && !windows[`seven_day_${name}`]) add(`seven_day_${name}`, m);
    }
  }
  // Only the windows that apply to every model stop the whole account.
  const general = (['five_hour', 'seven_day'] as const).map((n) => [n, windows[n]] as const).filter((x): x is readonly ['five_hour' | 'seven_day', NonNullable<(typeof windows)[string]>] => x[1] !== undefined);
  const fullest = [...general].sort((a, b) => b[1].utilization - a[1].utilization)[0];
  const full = general.filter(([, w]) => w.utilization >= 1);
  return {
    limits: {
      limited: full.length > 0,
      utilization: fullest?.[1].utilization,
      window: fullest?.[0],
      // The account is usable again only when every full window has reset.
      resetsAt: full.length ? full.map(([, w]) => w.resetsAt).filter((d): d is Date => d !== undefined).sort((a, b) => b.getTime() - a.getTime())[0] : undefined,
      windows,
      plan: typeof r.subscription_type === 'string' ? r.subscription_type : undefined,
    },
  };
}

/** Ask Claude Code for this account's limits. Uses none of the allowance. Resolves to a reason in words when it cannot say. */
export function readClaudeUsage(command: string, env: NodeJS.ProcessEnv, timeoutMs = 20_000): Promise<{ limits?: LimitInfo; error?: string }> {
  return new Promise((resolve) => {
    let done = false;
    let buffer = '';
    // An empty folder, so nothing of a project is read and no session is tied to one.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-usage-'));
    const child = spawn(command, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (out: { limits?: LimitInfo; error?: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      fs.rm(cwd, { recursive: true, force: true }, () => undefined);
      resolve(out);
    };
    const timer = setTimeout(() => finish({ error: 'Claude Code did not answer in time.' }), timeoutMs);
    child.on('error', (err) => finish({ error: `Claude Code could not be started: ${err.message}` }));
    child.on('exit', () => finish({ error: 'Claude Code stopped before it answered. An older version may not know this request.' }));
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        let msg: { type?: unknown; response?: { subtype?: unknown; request_id?: unknown; response?: unknown; error?: unknown } };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type !== 'control_response' || msg.response?.request_id !== 'usage') continue;
        if (msg.response.subtype !== 'success') return finish({ error: `Claude Code could not report its limits: ${String(msg.response.error ?? 'no reason given')}` });
        return finish(parseClaudeUsage(msg.response.response));
      }
    });
    // skip_behaviors: only the plan limits are wanted, not a scan of past conversations on this computer.
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } })}\n`);
  });
}

/** The limits of an account, for the tools that can say without spending anything. Undefined for tools that cannot. */
export function readLimits(agent: string, command: string, env: NodeJS.ProcessEnv): Promise<{ limits?: LimitInfo; error?: string }> | undefined {
  if (agent === 'claude') return readClaudeUsage(command, env);
  if (agent === 'codex') return readCodexLimits(command, env);
  return undefined;
}
