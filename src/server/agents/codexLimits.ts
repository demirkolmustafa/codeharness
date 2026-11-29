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

/** Ask the Codex tool for this account's limits. Resolves to a reason in words when it cannot say. */
export function readCodexLimits(command: string, env: NodeJS.ProcessEnv, timeoutMs = 20_000): Promise<{ limits?: CodexLimits; error?: string }> {
  return new Promise((resolve) => {
    let done = false;
    let buffer = '';
    const child = spawn(command, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (out: { limits?: CodexLimits; error?: string }) => {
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
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (msg.id === 2) {
          if (msg.error) return finish({ error: /authentication required/i.test(String(msg.error.message)) ? 'This Codex account is not signed in with a ChatGPT plan, so it has no usage window to report.' : `Codex could not report its limits: ${String(msg.error.message ?? '')}` });
          const limits = parseCodexLimits(msg.result);
          return finish(limits ? { limits } : { error: 'Codex answered in a form this version of the harness does not understand.' });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'codeharness', version: '0.1.0' } } });
  });
}
