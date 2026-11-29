import { spawn } from 'node:child_process';
import type { LimitInfo } from './adapter.ts';

// Codex keeps its usage limits behind its "app server", a small protocol the
// tool speaks over standard input and output (one JSON message per line).
// Asking it costs no model usage: start it, say hello, ask for the limits,
// stop it. The request and the shape of the answer below are taken from the
// protocol description the tool prints itself (`codex app-server
// generate-json-schema`, method `account/rateLimits/read`), checked for
// versions 0.153.4 and 0.172.0.

interface Window {
  usedPercent?: unknown;
  windowDurationMins?: unknown;
  resetsAt?: unknown;
}

export type CodexLimits = LimitInfo;

const windowName = (mins: unknown, fallback: string) =>
  mins === 300 ? 'five_hour' : mins === 10080 ? 'seven_day' : typeof mins === 'number' && mins > 0 ? (mins % 1440 === 0 ? `${mins / 1440}_day` : mins % 60 === 0 ? `${mins / 60}_hour` : `${mins}_minute`) : fallback;

/** Turn the tool's answer into the harness's own picture of an account's limits. Exported for tests. */
export function parseCodexLimits(result: unknown): CodexLimits | undefined {
  const r = result as { rateLimits?: { primary?: Window | null; secondary?: Window | null; planType?: unknown; rateLimitReachedType?: unknown }; rateLimitResetCredits?: { availableCount?: unknown } | null } | undefined;
  const snap = r?.rateLimits;
  if (!snap || typeof snap !== 'object') return undefined;
  const windows: NonNullable<LimitInfo['windows']> = {};
  for (const [w, fallback] of [[snap.primary, 'primary'], [snap.secondary, 'secondary']] as const) {
    if (!w || typeof w.usedPercent !== 'number') continue;
    windows[windowName(w.windowDurationMins, fallback)] = { utilization: Math.max(0, w.usedPercent) / 100, resetsAt: typeof w.resetsAt === 'number' ? new Date(w.resetsAt * 1000) : undefined };
  }
  const entries = Object.entries(windows);
  const fullest = entries.sort((a, b) => b[1].utilization - a[1].utilization)[0];
  const reached = typeof snap.rateLimitReachedType === 'string';
  return {
    limited: reached || entries.some(([, w]) => w.utilization >= 1),
    utilization: fullest?.[1].utilization,
    window: fullest?.[0],
    resetsAt: reached || (fullest && fullest[1].utilization >= 1) ? fullest?.[1].resetsAt : undefined,
    windows,
    plan: typeof snap.planType === 'string' ? snap.planType : undefined,
    resetCredits: typeof r?.rateLimitResetCredits?.availableCount === 'number' ? r.rateLimitResetCredits.availableCount : undefined,
  };
}

type Answer = { result?: unknown; error?: string };

/** One request to the Codex tool's app server: start it, say hello, ask, stop it. */
function codexRequest(command: string, env: NodeJS.ProcessEnv, method: string, params: unknown, timeoutMs: number): Promise<Answer> {
  return new Promise((resolve) => {
    let done = false;
    let buffer = '';
    const child = spawn(command, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (out: Answer) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(out);
    };
    const timer = setTimeout(() => finish({ error: 'Codex did not answer in time.' }), timeoutMs);
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', (err) => finish({ error: `Codex could not be started: ${err.message}` }));
    child.on('exit', () => finish({ error: 'Codex stopped before it answered.' }));
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        let msg: { id?: unknown; result?: unknown; error?: { message?: unknown } };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) return finish({ error: `Codex refused the connection: ${String(msg.error.message ?? '')}` });
          send({ method: 'initialized' });
          send(params === undefined ? { id: 2, method } : { id: 2, method, params });
        } else if (msg.id === 2) {
          return finish(msg.error ? { error: String(msg.error.message ?? 'no reason given') } : { result: msg.result });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'codeharness', version: '0.1.0' } } });
  });
}

const NO_PLAN = 'This Codex account is not signed in with a ChatGPT plan, so it has no usage window and no limit resets.';

/** Ask the Codex tool for this account's limits. Resolves to a reason in words when it cannot say. */
export async function readCodexLimits(command: string, env: NodeJS.ProcessEnv, timeoutMs = 20_000): Promise<{ limits?: CodexLimits; error?: string }> {
  const a = await codexRequest(command, env, 'account/rateLimits/read', undefined, timeoutMs);
  if (a.error) return { error: /authentication required/i.test(a.error) ? NO_PLAN : /^Codex /.test(a.error) ? a.error : `Codex could not report its limits: ${a.error}` };
  const limits = parseCodexLimits(a.result);
  return limits ? { limits } : { error: 'Codex answered in a form this version of the harness does not understand.' };
}

export type ResetOutcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed';

/**
 * Spend one of the account's limit resets (method `account/rateLimitResetCredit/consume`).
 * This cannot be undone, so it only ever happens when the owner presses the button.
 * The same key sent twice counts once, so a repeated click cannot spend two.
 */
export async function useCodexReset(command: string, env: NodeJS.ProcessEnv, idempotencyKey: string, timeoutMs = 30_000): Promise<{ outcome?: ResetOutcome; error?: string }> {
  const a = await codexRequest(command, env, 'account/rateLimitResetCredit/consume', { idempotencyKey }, timeoutMs);
  if (a.error) return { error: /authentication required/i.test(a.error) ? NO_PLAN : /^Codex /.test(a.error) ? a.error : `Codex could not use a reset: ${a.error}` };
  const outcome = (a.result as { outcome?: unknown } | undefined)?.outcome;
  return outcome === 'reset' || outcome === 'nothingToReset' || outcome === 'noCredit' || outcome === 'alreadyRedeemed' ? { outcome } : { error: 'Codex answered in a form this version of the harness does not understand. Check in the Codex app whether a reset was used.' };
}
