import { PROVIDER_IDS } from '../../shared/providers.ts';
import { providerEnv } from './providers.ts';
import type { AgentId, ModelOption, TierModels } from '../../shared/types.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from './process.ts';

// What an installed tool can tell us about itself: whether it still accepts
// the options the harness passes, whether a newer version exists, and which
// models it offers. Everything here comes from the tool or the package
// registry at run time; no model names are written into the harness.

type CliId = Exclude<AgentId, 'mock'>;

interface CatalogSpec {
  npmPackage: string;
  updateCommand: string;
  /** The program and arguments that perform the update. `command` is the tool as configured in settings. */
  update(command: string): { cmd: string; args: string[] };
  /** Arguments that print the help text listing the options the harness uses. */
  helpArgs: string[];
  /** Options the adapter passes. If the help text stops mentioning one, the tool changed. */
  requiredFlags: string[];
  models(command: string, help: string): Promise<ModelOption[]>;
  /** The model this tool uses when the harness names none, if that can be read from its own configuration. */
  defaultModel?(): string | undefined;
  suggestTiers(models: ModelOption[]): TierModels;
}

const run = async (command: string, args: string[], timeoutMs = 20_000, env?: Record<string, string>) => {
  try {
    const res = await runProcess(command, args, { cwd: process.cwd(), timeoutMs, maxCapture: 5_000_000, env: env ? { ...process.env, ...env } : undefined });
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
    update: (command) => ({ cmd: command, args: ['update'] }),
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
    update: (command) => ({ cmd: command, args: ['update'] }),
    helpArgs: ['exec', '--help'],
    requiredFlags: ['--sandbox', '--skip-git-repo-check', '--color', '--json', '--model'],
    async models(command) {
      const out = await run(command, ['debug', 'models']);
      try {
        const parsed = JSON.parse(out.slice(out.indexOf('{'))) as { models?: { slug?: string; description?: string; visibility?: string }[] };
        return (parsed.models ?? []).filter((m) => m.slug && m.visibility !== 'hide').map((m) => ({ id: m.slug!, description: m.description }));
      } catch {
        return [];
      }
    },
    // Codex keeps its default in a `model = "..."` line of its config file ($CODEX_HOME, or ~/.codex).
    defaultModel() {
      try {
        const text = fs.readFileSync(path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'config.toml'), 'utf8');
        // Only the top-level setting counts: stop at the first [section].
        return /^model\s*=\s*["']([^"']+)["']/m.exec(text.split(/^\[/m)[0] ?? '')?.[1];
      } catch {
        return undefined;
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
    // Gemini CLI has no update command of its own; this is right only if it was installed with npm.
    update: () => ({ cmd: 'npm', args: ['install', '-g', '@google/gemini-cli@latest'] }),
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
    update: (command) => ({ cmd: command, args: ['upgrade'] }),
    helpArgs: ['run', '--help'],
    requiredFlags: ['--model', '--auto'],
    async models(command) {
      // With the owner's own keys present, OpenCode lists those providers' models too. Their models come first: they are the ones asked for.
      const out = await run(command, ['models'], 60_000, providerEnv());
      const ids = out.split('\n').map((l) => l.trim()).filter((l) => /^[\w.-]+\/[\w.:/@-]+$/.test(l));
      const own = (id: string) => (PROVIDER_IDS as readonly string[]).includes(id.split('/')[0]!);
      return [...ids.filter(own), ...ids.filter((id) => !own(id))].slice(0, 2000).map((id) => ({ id }));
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
  warning?: string;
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
  const newer = isNewer(latest, installedVersion) ? latest : undefined;
  // A default model this installed version has never heard of is the usual sign of an old command-line
  // tool sharing its settings with a newer app: the app can use the model, this version cannot.
  const preferred = spec.defaultModel?.();
  const unknown = preferred && models.length > 0 && !models.some((m) => m.id === preferred);
  return {
    warning: unknown
      ? `This tool's own default model is "${preferred}", which this installed version does not know. Runs that do not name a model will fail. ${newer ? `Update the tool (version ${newer} is available), or` : 'Either update the tool, or'} choose a model from its list for each role that uses it.`
      : undefined,
    // No help text at all means we could not check, which is not the same as incompatible.
    missingFlags: help ? spec.requiredFlags.filter((f) => !help.includes(f)) : [],
    newerVersion: newer,
    updateCommand: spec.updateCommand,
    models,
    suggestedTiers: spec.suggestTiers(models),
  };
}

const updating = new Set<string>();

/**
 * Run a tool's own update. This changes a program installed on this computer,
 * so it only ever happens when the owner presses the button for it.
 */
export async function updateTool(id: CliId, command: string): Promise<{ ok: boolean; output: string }> {
  if (updating.has(id)) throw new Error('This tool is already being updated.');
  updating.add(id);
  try {
    const { cmd, args } = CATALOG[id].update(command);
    const res = await runProcess(cmd, args, { cwd: os.homedir(), timeoutMs: 10 * 60_000 });
    return { ok: res.exitCode === 0 && !res.timedOut, output: res.output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trim().slice(-2500) };
  } finally {
    updating.delete(id);
  }
}
