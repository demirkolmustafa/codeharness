import fs from 'node:fs';
import path from 'node:path';
import { checkEnv } from '../agents/env.ts';
import { runProcess } from '../agents/process.ts';
import { getSettings } from '../agents/registry.ts';
import { loadChecks } from './checks.ts';
import { checkoutClean, removeClean, shaOf } from './git.ts';

// Mutation testing: put one small deliberate fault into the code and run the
// tests. If they still pass, nothing was really checking that line. Tests
// written by a model are prone to exactly this: they run the code without
// pinning down what it must do.
//
// The faults here are simple swaps that mean the opposite in most languages
// with C-like or Python-like syntax. This is a spot check on a handful of
// lines, not a full mutation run with a dedicated tool.

export interface Mutant {
  file: string;
  line: number;
  /** The line as written. */
  original: string;
  /** The same line with one fault in it. */
  mutated: string;
  /** The fault in words, for example "=== became !==". */
  change: string;
}

const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|py|go|java|kt|rb|cs|php|rs|swift)$/;
const NOT_PRODUCT = /(^|\/)(tests?|__tests__|acceptance|spec|e2e|fixtures?|mocks?|node_modules|dist|build|scripts|\.harness)\/|\.(test|spec|d)\.[a-z]+$|(^|\/)[^/]*\.config\.[a-z]+$/i;
/** Each swap: what to look for, what to put in its place. Order matters: longer operators first. */
const SWAPS: [RegExp, string, string][] = [
  [/===/, '!==', '=== became !=='],
  [/!==/, '===', '!== became ==='],
  [/(?<![=!<>])==(?!=)/, '!=', '== became !='],
  [/!=(?!=)/, '==', '!= became =='],
  [/<=/, '>', '<= became >'],
  [/>=/, '<', '>= became <'],
  [/&&/, '||', '&& became ||'],
  [/\|\|/, '&&', '|| became &&'],
  [/\btrue\b/, 'false', 'true became false'],
  [/\bfalse\b/, 'true', 'false became true'],
  [/\bTrue\b/, 'False', 'True became False'],
  [/\bFalse\b/, 'True', 'False became True'],
  [/ and /, ' or ', 'and became or'],
  [/ \+ /, ' - ', '+ became -'],
  [/ < /, ' >= ', '< became >='],
  [/ > /, ' <= ', '> became <='],
];

export const isProductCode = (file: string): boolean => SOURCE.test(file) && !NOT_PRODUCT.test(file);

/** Is the position inside a quoted string, as far as one line can tell? */
function inString(line: string, index: number): boolean {
  let quote = '';
  for (let i = 0; i < index; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
  }
  return quote !== '';
}

/** Every line of a file where one of the swaps applies to real code. */
export function candidates(file: string, text: string): Mutant[] {
  const out: Mutant[] = [];
  text.split('\n').forEach((original, i) => {
    const t = original.trim();
    if (!t || /^(\/\/|#|\*|\/\*|import\b|from\b|export\s*\{|package\b|using\b|use\b|require\(|@)/.test(t) || t.length > 240) return;
    for (const [find, put, change] of SWAPS) {
      const m = find.exec(original);
      if (!m || inString(original, m.index) || /=>/.test(original.slice(Math.max(0, m.index - 1), m.index + 2))) continue;
      out.push({ file, line: i + 1, original, mutated: original.slice(0, m.index) + put + original.slice(m.index + m[0].length), change });
      break;
    }
  });
  return out;
}

/** A few faults, spread over the files rather than bunched in one. */
export function chooseMutants(files: { file: string; text: string }[], max: number): Mutant[] {
  const all = files.flatMap((f) => candidates(f.file, f.text));
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, i) => all[Math.floor(((i + 0.5) * all.length) / max)]!);
}

export interface MutationResult {
  tested: number;
  survived: Mutant[];
  /** Faults that could not be tried: the time ran out, or the line was no longer there. */
  skipped: number;
}

/**
 * Try each fault in a clean copy of one exact commit: put it in, run the unit
 * tests and the acceptance tests, take it out. A fault "survives" when every
 * test still passes with it in place.
 */
export async function mutationRun(ws: string, ref: string, scratch: string, mutants: Mutant[], budgetMs = 8 * 60_000): Promise<MutationResult> {
  const settings = getSettings();
  const env = { ...checkEnv(process.env, settings.shieldCredentials, settings.passThroughEnv).env, CI: 'true' };
  const result: MutationResult = { tested: 0, survived: [], skipped: 0 };
  const deadline = Date.now() + budgetMs;
  try {
    await checkoutClean(ws, await shaOf(ws, ref), scratch);
    const checks = loadChecks(scratch);
    if (checks.install) await runProcess('sh', ['-c', checks.install], { cwd: scratch, timeoutMs: 15 * 60_000, env });
    for (const m of mutants) {
      const file = path.join(scratch, m.file);
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      const lines = text.split('\n');
      if (Date.now() > deadline || lines[m.line - 1] !== m.original) {
        result.skipped++;
        continue;
      }
      lines[m.line - 1] = m.mutated;
      fs.writeFileSync(file, lines.join('\n'));
      try {
        let noticed = false;
        for (const command of [checks.test, checks.acceptance]) {
          const res = await runProcess('sh', ['-c', command], { cwd: scratch, timeoutMs: Math.max(30_000, deadline - Date.now() + 60_000), env });
          if (res.exitCode !== 0 || res.timedOut) {
            noticed = true;
            break;
          }
        }
        result.tested++;
        if (!noticed) result.survived.push(m);
      } finally {
        fs.writeFileSync(file, text);
      }
    }
  } catch {
    // A spot check that cannot run tells us nothing; it is not a failure of the ticket.
  } finally {
    await removeClean(ws, scratch).catch(() => undefined);
  }
  return result;
}
