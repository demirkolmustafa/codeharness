import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { CheckResult, ExampleEvidence } from '../../shared/types.ts';
import { checkEnv } from '../agents/env.ts';
import { getSettings } from '../agents/registry.ts';
import { checkoutClean, removeClean, shaOf, treeOf } from './git.ts';
import { runProcess } from '../agents/process.ts';

const ChecksSchema = z.object({
  install: z.string().min(1).optional(),
  test: z.string().min(1),
  acceptance: z.string().min(1),
  lint: z.string().min(1).optional(),
  typecheck: z.string().min(1).optional(),
});
export type Checks = z.infer<typeof ChecksSchema>;

export function loadChecks(cwd: string): Checks {
  const file = path.join(cwd, '.harness', 'checks.json');
  if (!fs.existsSync(file)) throw new Error('The architect did not produce .harness/checks.json, so the project cannot be verified.');
  const parsed = ChecksSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`.harness/checks.json is invalid: ${parsed.error.message}`);
  return parsed.data;
}

export interface Verified {
  sha: string;
  tree: string;
  results: CheckResult[];
  ok: boolean;
}

/**
 * Run the project's own verification commands against one exact commit, in a
 * clean copy of it. These are the automated brakes: an agent saying "tests
 * pass" is never taken on trust, and neither is the folder it worked in.
 *
 * This is cleaner than checking in place but it is not a separate machine:
 * the commands still run on this computer as the same user.
 */
export async function verifyCommit(ws: string, ref: string, scratch: string, only?: (keyof Checks)[]): Promise<Verified> {
  const settings = getSettings();
  const sha = await shaOf(ws, ref);
  const tree = await treeOf(ws, ref);
  await checkoutClean(ws, sha, scratch);
  try {
    const checks = loadChecks(scratch);
    const order: (keyof Checks)[] = ['install', 'typecheck', 'lint', 'test', 'acceptance'];
    const results: CheckResult[] = [];
    for (const name of order) {
      const command = checks[name];
      if (!command || (only && name !== 'install' && !only.includes(name))) continue;
      const res = await runProcess('sh', ['-c', command], { cwd: scratch, timeoutMs: 15 * 60_000, env: { ...checkEnv(process.env, settings.shieldCredentials, settings.passThroughEnv).env, CI: 'true' } });
      const ok = res.exitCode === 0 && !res.timedOut;
      // The scratch path means nothing to anyone reading the output, and would make identical failures look different.
      results.push({ name, command, ok, sha, exitCode: res.timedOut ? 124 : res.exitCode, output: res.output.split(scratch).join('.').slice(-6000) });
      if (!ok && name === 'install') break; // nothing else can work without dependencies
    }
    return { sha, tree, results, ok: results.every((r) => r.ok) };
  } finally {
    await removeClean(ws, scratch);
  }
}

/**
 * A fingerprint of what failed, ignoring things that change on every run
 * (timings, counts, ids). Two attempts with the same fingerprint failed the same way.
 */
export function failureSignature(parts: string[]): string {
  const text = parts.join('\n').toLowerCase().replace(/0x[0-9a-f]+/g, '#').replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Find, in the acceptance test output, the line that reports each example.
 * Acceptance tests are named with their example id ("E3 ..."). Test runners
 * print results differently, so this recognises the common pass and fail
 * markers; an example it cannot find is reported as not seen, never as passed.
 */
export function parseExampleResults(output: string, exampleIds: string[]): Record<string, ExampleEvidence> {
  const out: Record<string, ExampleEvidence> = Object.fromEntries(exampleIds.map((id) => [id, { state: 'not_seen' as const }]));
  const FAIL = /(^|\s)(not ok|✕|✗|✖|×|failed|failure|fail)(\s|:|$)/i;
  const PASS = /(^|\s)(ok|✓|✔|√|passed|pass)(\s|:|$)/i;
  for (const raw of output.split('\n')) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trim();
    const state = FAIL.test(line) ? 'failed' : PASS.test(line) ? 'passed' : undefined;
    if (!state) continue;
    for (const id of exampleIds) {
      if (!new RegExp(`(^|[^A-Za-z0-9])${id}([^A-Za-z0-9]|$)`).test(line)) continue;
      // A failure anywhere wins: one failing line for an example outweighs a passing one.
      if (out[id]!.state !== 'failed') out[id] = { state, line: line.slice(0, 200) };
    }
  }
  return out;
}

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const TELLS_FAILURE = /(\b\d+\s+(failed|failing|flaky|errors?|did not run|interrupted)\b)|^\s*\d+\)\s|\u2718|\u2717|\u00d7|^\s*(FAIL|not ok)\b|\b(AssertionError|TypeError|ReferenceError|SyntaxError|Error:|Timeout|timed out|Test timeout|expect\()/i;

/**
 * The lines of a failed check's output that say what failed. Test tools end
 * with a line of totals such as "4 passed", which reads as good news; the
 * lines that name the failing tests come earlier.
 */
export function failureLines(output: string, max = 8): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of output.replace(ANSI, '').split('\n')) {
    const line = raw.trim().replace(/\s+/g, ' ').slice(0, 220);
    if (!line || seen.has(line) || !TELLS_FAILURE.test(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  // The totals ("2 failed") are worth more than the tenth stack line: keep the first few and the last few.
  return lines.length <= max ? lines : [...lines.slice(0, Math.ceil(max / 2)), ...lines.slice(-Math.floor(max / 2))];
}

export function describeFailures(results: CheckResult[]): string {
  return results
    .filter((r) => !r.ok)
    .map((r) => `The check "${r.name}" (\`${r.command}\`) failed. Output:\n\n${r.output.slice(-3000)}`)
    .join('\n\n');
}
