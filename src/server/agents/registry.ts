import { DEFAULT_TOOLS } from '../../shared/tools.ts';
import type { AgentId, AgentStatus, RoleAssignment, RoleId, Settings } from '../../shared/types.ts';
import { ROLES } from '../../shared/types.ts';
import { loadStoredSettings } from '../core/store.ts';
import type { AgentAdapter } from './adapter.ts';
import { CLI_SPECS, createCliAdapter } from './cli.ts';
import { mockAdapter } from './mock.ts';

const CLI_IDS = ['claude', 'codex', 'gemini', 'opencode'] as const;

/** How many agents work at the same time unless the owner says otherwise. The harness's own tests pin it to one, so their order of events is fixed. */
const DEFAULT_PARALLEL_AGENTS = Math.min(8, Math.max(1, Number(process.env.CODEHARNESS_DEFAULT_AGENTS) || 3));

export function defaultSettings(preferred: AgentId = 'claude'): Settings {
  const roles = Object.fromEntries(ROLES.map((r) => [r, { agent: preferred, model: '' }])) as Settings['roles'];
  const agents = Object.fromEntries(
    CLI_IDS.map((id) => [id, { command: CLI_SPECS[id].defaultCommand, extraArgs: [] }]),
  ) as unknown as Settings['agents'];
  const fallbacks = Object.fromEntries(ROLES.map((r) => [r, []])) as unknown as Settings['fallbacks'];
  return { roles, agents, maxFixAttempts: 3, runTimeoutMinutes: 30, maxQuestionRounds: 6, parallelAgents: DEFAULT_PARALLEL_AGENTS, marketResearch: process.env.CODEHARNESS_DEFAULT_MARKET !== '0', sideTasks: process.env.CODEHARNESS_DEFAULT_SIDE !== '0', realChecks: process.env.CODEHARNESS_DEFAULT_REAL !== '0', webResearch: true, confirmVision: process.env.CODEHARNESS_DEFAULT_VISION !== '0', blockedReports: process.env.CODEHARNESS_DEFAULT_BLOCKED !== '0', selfRepair: process.env.CODEHARNESS_DEFAULT_BLOCKED !== '0', tools: structuredClone(DEFAULT_TOOLS), shieldCredentials: true, passThroughEnv: [], agentVoice: 'ultracave', profiles: [], fallbacks, limitCooldownMinutes: 60, switchThreshold: 0.95, preferSoonestReset: true, waitForReset: false, maxWaitHours: 12 };
}

export function getSettings(): Settings {
  const stored = loadStoredSettings();
  const base = defaultSettings();
  if (!stored) return base;
  // Settings saved by an earlier version had one "implementer" role; its choice carries over to the three developer roles.
  const legacy = stored.roles as Record<string, RoleAssignment | undefined> | undefined;
  const legacyFallbacks = stored.fallbacks as Record<string, RoleAssignment[] | undefined> | undefined;
  const inherit = (role: RoleId) => (role === 'advisor' ? 'architect' : ['backend', 'frontend', 'devops'].includes(role) ? 'implementer' : role === 'pentester' ? 'security' : role === 'persona_tester' || role === 'ux_tester' ? 'tester' : role === 'ux_designer' || role === 'writer' ? 'analyst' : role);
  const roles = Object.fromEntries(ROLES.map((r) => [r, legacy?.[r] ?? legacy?.[inherit(r)] ?? base.roles[r]])) as Settings['roles'];
  const fallbacks = Object.fromEntries(ROLES.map((r) => [r, legacyFallbacks?.[r] ?? legacyFallbacks?.[inherit(r)] ?? []])) as unknown as Settings['fallbacks'];
  return { ...base, ...stored, roles, fallbacks, agents: { ...base.agents, ...stored.agents } };
}

export function getAdapter(id: AgentId, settings: Settings = getSettings()): AgentAdapter {
  if (id === 'mock') return mockAdapter;
  const config = settings.agents[id];
  // Codex confines the agent to its own sandbox, which by default has no network. This is Codex's own
  // setting for allowing it; without it the agent cannot open a local port or start a browser for tests.
  if (id === 'codex' && settings.codexSandboxNetwork) return createCliAdapter(id, { ...config, extraArgs: [...config.extraArgs, '-c', 'sandbox_workspace_write.network_access=true'] });
  return createCliAdapter(id, config);
}

let detected: { key: string; at: number; result: Promise<AgentStatus[]> } | undefined;

/**
 * Find the installed tools and ask each about its version, options and models.
 * This starts several programs, so the answer is reused for a minute unless a refresh is asked for.
 */
export function detectAgents(settings: Settings = getSettings(), refresh = false): Promise<AgentStatus[]> {
  const key = JSON.stringify(settings.agents);
  if (!refresh && detected && detected.key === key && Date.now() - detected.at < 60_000) return detected.result;
  const all: AgentId[] = [...CLI_IDS, 'mock'];
  const result = Promise.all(all.map((id) => getAdapter(id, settings).detect()));
  detected = { key, at: Date.now(), result };
  return result;
}

/** The accounts to try for a role, in order. Demo projects always use the simulated agent. */
export function chainFor(role: RoleId, demo: boolean, settings: Settings = getSettings()): RoleAssignment[] {
  return demo ? [{ agent: 'mock', model: '' }] : [settings.roles[role], ...settings.fallbacks[role]];
}
