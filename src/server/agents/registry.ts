import type { AgentId, AgentStatus, RoleAssignment, RoleId, Settings } from '../../shared/types.ts';
import { ROLES } from '../../shared/types.ts';
import { loadStoredSettings } from '../core/store.ts';
import type { AgentAdapter } from './adapter.ts';
import { CLI_SPECS, createCliAdapter } from './cli.ts';
import { mockAdapter } from './mock.ts';

const CLI_IDS = ['claude', 'codex', 'gemini', 'opencode'] as const;

export function defaultSettings(preferred: AgentId = 'claude'): Settings {
  const roles = Object.fromEntries(ROLES.map((r) => [r, { agent: preferred, model: '' }])) as Settings['roles'];
  const agents = Object.fromEntries(
    CLI_IDS.map((id) => [id, { command: CLI_SPECS[id].defaultCommand, extraArgs: [] }]),
  ) as unknown as Settings['agents'];
  const fallbacks = Object.fromEntries(ROLES.map((r) => [r, []])) as unknown as Settings['fallbacks'];
  return { roles, agents, maxFixAttempts: 3, runTimeoutMinutes: 30, maxQuestionRounds: 6, profiles: [], fallbacks, limitCooldownMinutes: 60 };
}

export function getSettings(): Settings {
  const stored = loadStoredSettings();
  const base = defaultSettings();
  if (!stored) return base;
  return {
    ...base,
    ...stored,
    roles: { ...base.roles, ...stored.roles },
    agents: { ...base.agents, ...stored.agents },
    fallbacks: { ...base.fallbacks, ...stored.fallbacks },
  };
}

export function getAdapter(id: AgentId, settings: Settings = getSettings()): AgentAdapter {
  if (id === 'mock') return mockAdapter;
  return createCliAdapter(id, settings.agents[id]);
}

export async function detectAgents(settings: Settings = getSettings()): Promise<AgentStatus[]> {
  const all: AgentId[] = [...CLI_IDS, 'mock'];
  return Promise.all(all.map((id) => getAdapter(id, settings).detect()));
}

/** The accounts to try for a role, in order. Demo projects always use the simulated agent. */
export function chainFor(role: RoleId, demo: boolean, settings: Settings = getSettings()): RoleAssignment[] {
  return demo ? [{ agent: 'mock', model: '' }] : [settings.roles[role], ...settings.fallbacks[role]];
}
