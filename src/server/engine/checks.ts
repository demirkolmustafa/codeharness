import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { CheckResult } from '../../shared/types.ts';
import { runProcess } from '../agents/process.ts';

const ChecksSchema = z.object({
  install: z.string().min(1).optional(),
  test: z.string().min(1),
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

/**
 * Run the project's own verification commands. These are the automated
 * brakes: an agent saying "tests pass" is never taken on trust.
 */
export async function runChecks(cwd: string, onOutput?: (chunk: string) => void): Promise<CheckResult[]> {
  const checks = loadChecks(cwd);
  const order: (keyof Checks)[] = ['install', 'typecheck', 'lint', 'test'];
  const results: CheckResult[] = [];
  for (const name of order) {
    const command = checks[name];
    if (!command) continue;
    onOutput?.(`\n$ ${command}\n`);
    const res = await runProcess('sh', ['-c', command], { cwd, timeoutMs: 15 * 60_000, onOutput });
    const ok = res.exitCode === 0 && !res.timedOut;
    results.push({ name, command, ok, output: res.output.slice(-6000) });
    if (!ok && name === 'install') break; // nothing else can work without dependencies
  }
  return results;
}

export function describeFailures(results: CheckResult[]): string {
  return results
    .filter((r) => !r.ok)
    .map((r) => `The check "${r.name}" (\`${r.command}\`) failed. Output:\n\n${r.output.slice(-3000)}`)
    .join('\n\n');
}
