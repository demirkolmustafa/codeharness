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
  /** Optional: fails when the code breaks one of the architecture's own rules about which part may use which. */
  architecture: z.string().min(1).optional(),
  /** Optional: rewrites the files named after it into the project's standard formatting. */
  format: z.string().min(1).optional(),
  /** Optional: starts the product, saves pictures of its screens to .harness/tmp/screens/, and stops. */
  screenshots: z.string().min(1).optional(),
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
/** Which check of which project is running at this moment, so the page can say what the harness itself is busy with. Kept in memory only. */
const checking = new Map<string, { name: string; step: number; of: number; startedAt: string }>();
export const checkingNow = (ws: string) => checking.get(ws);

export async function verifyCommit(ws: string, ref: string, scratch: string, only?: (keyof Checks)[]): Promise<Verified> {
  const settings = getSettings();
  const sha = await shaOf(ws, ref);
  const tree = await treeOf(ws, ref);
  await checkoutClean(ws, sha, scratch);
  try {
    const checks = loadChecks(scratch);
    const order: (keyof Checks)[] = ['install', 'typecheck', 'lint', 'architecture', 'test', 'acceptance'];
    const results: CheckResult[] = [];
    const planned = order.filter((name) => checks[name] && !(only && name !== 'install' && !only.includes(name)));
    for (const name of order) {
      const command = checks[name];
      if (!command || (only && name !== 'install' && !only.includes(name))) continue;
      checking.set(ws, { name, step: planned.indexOf(name) + 1, of: planned.length, startedAt: new Date().toISOString() });
      const res = await runProcess('sh', ['-c', command], { cwd: scratch, timeoutMs: 15 * 60_000, env: { ...checkEnv(process.env, settings.shieldCredentials, settings.passThroughEnv).env, CI: 'true' } });
      const ok = res.exitCode === 0 && !res.timedOut;
      // The scratch path means nothing to anyone reading the output, and would make identical failures look different.
      results.push({ name, command, ok, sha, exitCode: res.timedOut ? 124 : res.exitCode, output: res.output.split(scratch).join('.').slice(-6000) });
      if (!ok && name === 'install') break; // nothing else can work without dependencies
    }
    return { sha, tree, results, ok: results.every((r) => r.ok) };
  } finally {
    checking.delete(ws);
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

const PICTURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|jpe?g|webp)$/;

/**
 * Take pictures of the real product at one exact commit, if the project says
 * how (the `screenshots` command in .harness/checks.json). Runs in a clean copy,
 * like the checks, and copies the pictures to `outDir`. Returns their names, or
 * the reason none could be taken. Never throws: pictures are a help for the
 * owner, not a condition of the work.
 */
export async function captureScreens(ws: string, ref: string, scratch: string, outDir: string): Promise<{ files: string[]; problem?: string }> {
  const settings = getSettings();
  try {
    await checkoutClean(ws, await shaOf(ws, ref), scratch);
    const checks = loadChecks(scratch);
    if (!checks.screenshots) return { files: [] };
    const env = { ...checkEnv(process.env, settings.shieldCredentials, settings.passThroughEnv).env, CI: 'true' };
    if (checks.install) await runProcess('sh', ['-c', checks.install], { cwd: scratch, timeoutMs: 15 * 60_000, env });
    const from = path.join(scratch, '.harness', 'tmp', 'screens');
    fs.rmSync(from, { recursive: true, force: true });
    const res = await runProcess('sh', ['-c', checks.screenshots], { cwd: scratch, timeoutMs: 5 * 60_000, env });
    const found = fs.existsSync(from) ? fs.readdirSync(from).filter((f) => PICTURE.test(f) && fs.statSync(path.join(from, f)).size < 4_000_000).sort().slice(0, 8) : [];
    if (found.length === 0) return { files: [], problem: res.exitCode === 0 ? 'The command ran but saved no pictures.' : `The command that takes them failed: ${failureLines(res.output, 2).join(' · ') || res.output.trim().split('\n').pop() || 'no output'}`.slice(0, 300) };
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of found) fs.copyFileSync(path.join(from, f), path.join(outDir, f));
    return { files: found };
  } catch (err) {
    return { files: [], problem: err instanceof Error ? err.message.slice(0, 300) : String(err) };
  } finally {
    await removeClean(ws, scratch).catch(() => undefined);
  }
}


/**
 * Put the given files into the project's standard formatting, where the
 * architect named a formatter. It is a convenience, never a gate: if the
 * formatter cannot run, the files are left as the developer wrote them.
 */
export async function formatFiles(cwd: string, files: string[]): Promise<boolean | undefined> {
  let checks: Checks;
  try {
    checks = loadChecks(cwd);
  } catch {
    return undefined;
  }
  if (!checks.format || files.length === 0) return undefined; // nothing to do
  const settings = getSettings();
  const env = { ...checkEnv(process.env, settings.shieldCredentials, settings.passThroughEnv).env, CI: 'true' };
  const command = `${checks.format} ${files.map((f) => `'${f.replace(/'/g, `'\\''`)}'`).join(' ')}`;
  try {
    let res = await runProcess('sh', ['-c', command], { cwd, timeoutMs: 5 * 60_000, env });
    if (res.exitCode !== 0 && checks.install) {
      // The formatter is usually one of the project's own dependencies, which may not be installed in this copy yet.
      await runProcess('sh', ['-c', checks.install], { cwd, timeoutMs: 15 * 60_000, env });
      res = await runProcess('sh', ['-c', command], { cwd, timeoutMs: 5 * 60_000, env });
    }
    return res.exitCode === 0;
  } catch {
    return false;
  }
}
