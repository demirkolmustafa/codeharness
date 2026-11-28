import type { AccountState, RoleAssignment, Usage } from '../../shared/types.ts';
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
  saveAccounts(all);
}

export function markLimited(a: RoleAssignment, until: Date): void {
  const all = loadAccounts();
  const acc = entry(all, a);
  acc.limitedUntil = until.toISOString();
  acc.lastLimitAt = new Date().toISOString();
  saveAccounts(all);
}

export function clearLimit(key: string): void {
  const all = loadAccounts();
  if (all[key]) delete all[key].limitedUntil;
  saveAccounts(all);
}

export function listAccounts(): AccountState[] {
  return Object.values(loadAccounts()).sort((x, y) => x.key.localeCompare(y.key));
}

// Fallback for tools that do not report limits in a structured way: a failed
// run whose last output talks about limits. This is a heuristic on wording
// that has not been confirmed against each tool, so it only applies to runs
// that already exited with an error.
const LIMIT_WORDING = /(rate|usage|quota|token|request)s?[ -]limit|limit (reached|exceeded)|quota (exceeded|exhausted)|too many requests|\b429\b|out of credits|insufficient (credit|quota)/i;

export function looksLikeLimit(exitCode: number, outputTail: string): boolean {
  return exitCode !== 0 && LIMIT_WORDING.test(outputTail);
}
