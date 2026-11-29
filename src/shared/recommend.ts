import type { AgentId, RoleAssignment, RoleId, Tier, TierModels } from './types.ts';
import { ROLES } from './types.ts';

// A starting point for who does what. It encodes three judgements, not measurements:
//  1. Spend the strongest model where a mistake is expensive and the volume is low
//     (deciding what to build, how to build it, and judging the result).
//  2. Use a balanced model for the bulk of the work, and a fast one where the same
//     kind of run happens many times.
//  3. Whoever checks work should not be the same tool that produced it, because
//     a second tool does not share the first one's blind spots.
// Which tool is actually best at what changes with every model release; the
// usage page and delivery records are there to compare setups on real projects.

export interface RoleAdvice {
  tier: Tier;
  /** Tools in order of preference for this role. */
  prefer: AgentId[];
  why: string;
}

export const ROLE_ADVICE: Record<RoleId, RoleAdvice> = {
  analyst: { tier: 'strong', prefer: ['claude', 'codex', 'gemini'], why: 'A misunderstanding here is built into everything after it. Few runs, so cost is low.' },
  ux_designer: { tier: 'balanced', prefer: ['claude', 'gemini', 'codex'], why: 'Writing and structure more than deep reasoning.' },
  architect: { tier: 'strong', prefer: ['claude', 'codex', 'gemini'], why: 'The hardest decisions to reverse. One run per project.' },
  planner: { tier: 'strong', prefer: ['claude', 'codex', 'gemini'], why: 'A bad cut of the work wastes every developer run that follows.' },
  tester: { tier: 'balanced', prefer: ['claude', 'gemini', 'codex'], why: 'Writes the tests the developers must pass, so it should not be the developers\' tool.' },
  backend: { tier: 'balanced', prefer: ['codex', 'claude', 'gemini'], why: 'Most of the volume. Checks and review catch mistakes, so the top tier is rarely worth it.' },
  frontend: { tier: 'balanced', prefer: ['codex', 'claude', 'gemini'], why: 'Most of the volume, same reasoning as backend.' },
  devops: { tier: 'balanced', prefer: ['codex', 'claude', 'gemini'], why: 'Small, well-trodden tasks.' },
  reviewer: { tier: 'strong', prefer: ['claude', 'gemini', 'codex'], why: 'The last reader before a merge. Should be a different tool from the developers.' },
  persona_tester: { tier: 'fast', prefer: ['gemini', 'claude', 'codex'], why: 'Runs once per persona per test round, so speed and cost matter most.' },
  ux_tester: { tier: 'balanced', prefer: ['gemini', 'claude', 'codex'], why: 'One run per test round; a third point of view.' },
  security: { tier: 'strong', prefer: ['claude', 'gemini', 'codex'], why: 'Missed weaknesses are costly. One run per project.' },
  writer: { tier: 'balanced', prefer: ['claude', 'gemini', 'codex'], why: 'Clear writing for three kinds of reader; accuracy is checked by a second agent following the guides.' },
  advisor: { tier: 'strong', prefer: ['claude', 'codex', 'gemini'], why: 'Your own counsel on every hard decision. It runs only when you ask, so the best model costs little.' },
  pentester: { tier: 'strong', prefer: ['codex', 'gemini', 'claude'], why: 'Should be a different tool from the auditor, so the two do not miss the same thing.' },
};

/** Pairs where the second role checks the first and should use a different tool when there is a choice. */
const SEPARATE: [RoleId, RoleId][] = [
  ['backend', 'reviewer'],
  ['backend', 'tester'],
  ['security', 'pentester'],
];

export interface Recommendation {
  roles: Record<RoleId, RoleAssignment>;
  fallbacks: Record<RoleId, RoleAssignment[]>;
}

/**
 * Assign each role a tool and model from what is installed, with the other
 * installed tools as fallbacks at the same tier.
 */
export function recommendSetup(available: AgentId[], tiers: Partial<Record<AgentId, TierModels>>): Recommendation | undefined {
  const usable: AgentId[] = available.filter((a) => a !== 'mock');
  if (usable.length === 0) return undefined;
  const order = (role: RoleId) => [...ROLE_ADVICE[role].prefer, 'opencode' as AgentId].filter((a, i, all) => usable.includes(a) && all.indexOf(a) === i);
  const chosen = Object.fromEntries(ROLES.map((r) => [r, order(r)])) as Record<RoleId, AgentId[]>;

  for (const [maker, checker] of SEPARATE) {
    if (chosen[checker][0] !== chosen[maker][0]) continue;
    const other = chosen[checker].find((a) => a !== chosen[maker][0]);
    if (other) chosen[checker] = [other, ...chosen[checker].filter((a) => a !== other)];
  }

  const assign = (role: RoleId, agent: AgentId): RoleAssignment => ({ agent, model: tiers[agent]?.[ROLE_ADVICE[role].tier] ?? '', profile: '' });
  return {
    roles: Object.fromEntries(ROLES.map((r) => [r, assign(r, chosen[r][0]!)])) as Record<RoleId, RoleAssignment>,
    fallbacks: Object.fromEntries(ROLES.map((r) => [r, chosen[r].slice(1, 3).map((a) => assign(r, a))])) as Record<RoleId, RoleAssignment[]>,
  };
}
