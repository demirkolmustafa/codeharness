import type { AccountState, AgentId, RoleAssignment, Settings, Usage } from '../../shared/types.ts';
import { emit } from '../core/events.ts';
import { loadAccounts, saveAccounts } from '../core/store.ts';
import type { LimitInfo } from './adapter.ts';

// Resource monitoring: what each account has consumed through the harness,
// and whether it is currently resting after hitting a usage limit.

export const accountKey = (a: RoleAssignment) => `${a.agent}:${a.profile || 'default'}`;

function entry(all: Record<string, AccountState>, a: RoleAssignment): AccountState {
  const key = accountKey(a);
  return (all[key] ??= { key, agent: a.agent, profile: a.profile || 'default', runs: 0, seconds: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
}

export function isLimited(a: RoleAssignment, now = new Date()): boolean {
  const until = loadAccounts()[accountKey(a)]?.limitedUntil;
  return until !== undefined && new Date(until) > now;
}

export function limitedUntil(a: RoleAssignment): Date | undefined {
  const until = loadAccounts()[accountKey(a)]?.limitedUntil;
  return until ? new Date(until) : undefined;
}

/** The fullest usage window of an account that has not reset yet (0 to 1 and beyond), or undefined if the tool reports none. */
export function fullestWindow(a: RoleAssignment, now = new Date()): number | undefined {
  const windows = Object.values(loadAccounts()[accountKey(a)]?.windows ?? {}).filter((w) => !w.resetsAt || new Date(w.resetsAt) > now);
  return windows.length ? Math.max(...windows.map((w) => w.utilization)) : undefined;
}

/** When this account's allowance next resets, taking the latest-resetting window that is still open (normally the weekly one). */
export function nextReset(a: RoleAssignment, now = new Date()): Date | undefined {
  const times = Object.values(loadAccounts()[accountKey(a)]?.windows ?? {}).map((w) => (w.resetsAt ? new Date(w.resetsAt) : undefined)).filter((d): d is Date => d !== undefined && d > now);
  return times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : undefined;
}

export function recordRun(a: RoleAssignment, seconds: number, usage?: Usage, limit?: LimitInfo): void {
  const all = loadAccounts();
  const acc = entry(all, a);
  acc.runs++;
  acc.seconds += seconds;
  acc.inputTokens += usage?.inputTokens ?? 0;
  acc.outputTokens += usage?.outputTokens ?? 0;
  acc.costUsd += usage?.costUsd ?? 0;
  if (limit?.utilization !== undefined) acc.utilization = limit.utilization;
  if (limit?.window) acc.window = limit.window;
  if (limit?.resetsAt) acc.resetsAt = limit.resetsAt.toISOString();
  if (limit?.windows && Object.keys(limit.windows).length > 0) {
    acc.windows = Object.fromEntries(Object.entries(limit.windows).map(([name, w]) => [name, { utilization: w.utilization, resetsAt: w.resetsAt?.toISOString(), status: w.status }]));
    acc.checkedAt = new Date().toISOString();
  }
  if (limit?.plan) acc.plan = limit.plan;
  if (limit?.resetCredits !== undefined) acc.resetCredits = limit.resetCredits;
  const day = new Date().toISOString().slice(0, 10);
  const daily = (acc.daily ??= {});
  const d = (daily[day] ??= { runs: 0, seconds: 0, tokens: 0, costUsd: 0 });
  d.runs++;
  d.seconds += seconds;
  d.tokens += (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
  d.costUsd += usage?.costUsd ?? 0;
  for (const old of Object.keys(daily).sort().slice(0, -30)) delete daily[old];
  saveAccounts(all);
  emit({ type: 'accounts' });
}

/** Store limits that were read without a run (a check, or after a reset). */
export function recordLimits(a: RoleAssignment, limit: LimitInfo): void {
  const all = loadAccounts();
  const acc = entry(all, a);
  acc.utilization = limit.utilization;
  acc.window = limit.window;
  acc.resetsAt = limit.resetsAt?.toISOString();
  acc.windows = Object.fromEntries(Object.entries(limit.windows ?? {}).map(([name, w]) => [name, { utilization: w.utilization, resetsAt: w.resetsAt?.toISOString(), status: w.status }]));
  acc.checkedAt = new Date().toISOString();
  if (limit.plan) acc.plan = limit.plan;
  if (limit.resetCredits !== undefined) acc.resetCredits = limit.resetCredits;
  saveAccounts(all);
  emit({ type: 'accounts' });
}

export function markLimited(a: RoleAssignment, until: Date): void {
  const all = loadAccounts();
  const acc = entry(all, a);
  acc.limitedUntil = until.toISOString();
  acc.lastLimitAt = new Date().toISOString();
  saveAccounts(all);
  emit({ type: 'accounts' });
}

export function clearLimit(key: string): void {
  const all = loadAccounts();
  if (all[key]) delete all[key].limitedUntil;
  saveAccounts(all);
  emit({ type: 'accounts' });
}

/**
 * Every account the harness knows about: each configured profile, the default
 * sign-in of each installed agent tool, and anything that has usage recorded.
 */
export function listAccounts(settings?: Settings, installed: AgentId[] = []): AccountState[] {
  const all = loadAccounts();
  const blank = (agent: AgentId, profile: string): AccountState => ({ key: `${agent}:${profile}`, agent, profile, runs: 0, seconds: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  const out = new Map<string, AccountState>(Object.entries(all));
  for (const agent of installed) if (agent !== 'mock' && !out.has(`${agent}:default`)) out.set(`${agent}:default`, blank(agent, 'default'));
  for (const p of settings?.profiles ?? []) if (!out.has(`${p.agent}:${p.id}`)) out.set(`${p.agent}:${p.id}`, blank(p.agent, p.id));
  return [...out.values()]
    .map((a) => ({ ...a, label: a.profile === 'default' ? 'Default sign-in' : (settings?.profiles.find((p) => p.id === a.profile && p.agent === a.agent)?.label ?? a.profile) }))
    .sort((x, y) => x.agent.localeCompare(y.agent) || (x.profile === 'default' ? -1 : y.profile === 'default' ? 1 : x.label!.localeCompare(y.label!)));
}

// Fallback for tools that do not report limits in a structured way: a failed
// run whose last output talks about limits. This is a heuristic on wording
// that has not been confirmed against each tool, so it only applies to runs
// that already exited with an error.
const LIMIT_WORDING = /(rate|usage|quota|token|request)s?[ -]limit|limit (reached|exceeded)|quota (exceeded|exhausted)|too many requests|\b429\b|out of credits|insufficient (credit|quota)/i;

export function looksLikeLimit(exitCode: number, outputTail: string): boolean {
  return exitCode !== 0 && LIMIT_WORDING.test(outputTail);
}
