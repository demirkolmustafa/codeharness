import type { AgentId, ModelOption, TierModels } from '../../shared/types.ts';
import { runProcess } from './process.ts';

// What an installed tool can tell us about itself: whether it still accepts
// the options the harness passes, whether a newer version exists, and which
// models it offers. Everything here comes from the tool or the package
// registry at run time; no model names are written into the harness.

type CliId = Exclude<AgentId, 'mock'>;

interface CatalogSpec {
  npmPackage: string;
  updateCommand: string;
  /** Arguments that print the help text listing the options the harness uses. */
  helpArgs: string[];
  /** Options the adapter passes. If the help text stops mentioning one, the tool changed. */
  requiredFlags: string[];
  models(command: string, help: string): Promise<ModelOption[]>;
  suggestTiers(models: ModelOption[]): TierModels;
}

const run = async (command: string, args: string[], timeoutMs = 20_000) => {
  try {
    const res = await runProcess(command, args, { cwd: process.cwd(), timeoutMs, maxCapture: 5_000_000 });
    return res.exitCode === 0 ? res.output : '';
  } catch {
    return '';
  }
};

const pick = (models: ModelOption[], test: (m: ModelOption) => boolean) => models.find(test)?.id ?? '';
const NONE: TierModels = { strong: '', balanced: '', fast: '' };

export const CATALOG: Record<CliId, CatalogSpec> = {
  claude: {
    npmPackage: '@anthropic-ai/claude-code',
    updateCommand: 'claude update',
    helpArgs: ['--help'],
    requiredFlags: ['--print', '--output-format', '--verbose', '--permission-mode', '--allowedTools', '--model'],
    // Claude Code has no command that lists models; its help names the aliases it accepts.
    async models(_command, help) {
      const text = /--model <model>([\s\S]*?)(\n\s+--|\n\n|$)/.exec(help)?.[1] ?? '';
      return [...text.matchAll(/'([a-z][a-z0-9.-]{2,30})'/g)].map((m) => ({ id: m[1]!, description: 'Alias for the latest model of this family' }));
    },
    suggestTiers: (models) => {
      const has = (id: string) => (models.some((m) => m.id === id) ? id : '');
      return { strong: has('opus'), balanced: has('sonnet'), fast: has('sonnet') };
    },
  },
  codex: {
    npmPackage: '@openai/codex',
    updateCommand: 'codex update',
    helpArgs: ['exec', '--help'],
    requiredFlags: ['--sandbox', '--skip-git-repo-check', '--color', '--model'],
    async models(command) {
      const out = await run(command, ['debug', 'models']);
      try {
        const parsed = JSON.parse(out.slice(out.indexOf('{'))) as { models?: { slug?: string; description?: string; visibility?: string }[] };
        return (parsed.models ?? []).filter((m) => m.slug && m.visibility !== 'hide').map((m) => ({ id: m.slug!, description: m.description }));
      } catch {
        return [];
      }
    },
    // The catalogue describes each model in a sentence; these pick on that wording and are only a starting point.
    suggestTiers: (models) => {
      const current = models.filter((m) => !/legacy|previous generation/i.test(m.description ?? ''));
      return {
        strong: pick(current, (m) => /most capable/i.test(m.description ?? '')),
        balanced: pick(current, (m) => /go-to|balanced|everyday/i.test(m.description ?? '')),
        fast: pick(current, (m) => /affordable|cost-efficient/i.test(m.description ?? '')),
      };
    },
  },
  gemini: {
    npmPackage: '@google/gemini-cli',
    updateCommand: 'npm install -g @google/gemini-cli@latest',
    helpArgs: ['--help'],
    requiredFlags: ['--prompt', '--approval-mode', '--skip-trust', '--output-format', '--model'],
    async models(command, help) {
      if (!/gemini models/.test(help)) return []; // older versions cannot list models
      const out = await run(command, ['models', 'list']);
      return [...out.matchAll(/^([a-z][\w.-]+) \(/gm)].map((m) => ({ id: m[1]! }));
    },
    suggestTiers: (models) => ({
      strong: pick(models, (m) => /pro/i.test(m.id)),
      balanced: pick(models, (m) => m.id === 'auto'),
      fast: pick(models, (m) => /flash/i.test(m.id)),
    }),
  },
  opencode: {
    npmPackage: 'opencode-ai',
    updateCommand: 'opencode upgrade',
    helpArgs: ['run', '--help'],
    requiredFlags: ['--model', '--auto'],
    async models(command) {
      const out = await run(command, ['models']);
      return out.split('\n').map((l) => l.trim()).filter((l) => /^[\w.-]+\/[\w.:-]+$/.test(l)).slice(0, 300).map((id) => ({ id }));
    },
    suggestTiers: () => NONE, // too many providers to guess; choose from the list
  },
};

const numbers = (v: string) => (/(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1, 4) ?? []).map(Number);
export function isNewer(candidate: string, installed: string): boolean {
  const [a, b] = [numbers(candidate), numbers(installed)];
  if (a.length < 3 || b.length < 3) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

const latestCache = new Map<string, { at: number; version: string }>();
/** Newest published version of a tool, from the npm registry. Asked at most every six hours. */
async function latestVersion(pkg: string): Promise<string> {
  const hit = latestCache.get(pkg);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.version;
  const version = (await run('npm', ['view', pkg, 'version'], 15_000)).trim().split('\n').pop() ?? '';
  latestCache.set(pkg, { at: Date.now(), version });
  return version;
}

export interface Inspection {
  missingFlags: string[];
  newerVersion?: string;
  updateCommand: string;
  models: ModelOption[];
  suggestedTiers: TierModels;
}

/** Ask an installed tool about its options and models. */
export async function inspect(id: CliId, command: string, installedVersion: string): Promise<Inspection> {
  const spec = CATALOG[id];
  const help = await run(command, spec.helpArgs);
  const [models, latest] = await Promise.all([spec.models(command, help), latestVersion(spec.npmPackage)]);
  return {
    // No help text at all means we could not check, which is not the same as incompatible.
    missingFlags: help ? spec.requiredFlags.filter((f) => !help.includes(f)) : [],
    newerVersion: isNewer(latest, installedVersion) ? latest : undefined,
    updateCommand: spec.updateCommand,
    models,
    suggestedTiers: spec.suggestTiers(models),
  };
}
