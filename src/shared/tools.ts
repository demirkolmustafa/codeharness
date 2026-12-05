import type { AgentId, RoleId } from './types.ts';

/** Abilities beyond reading and writing files, which the owner can hand to chosen roles. The browser is the first. */
export const TOOL_IDS = ['browser'] as const;
export type ToolId = (typeof TOOL_IDS)[number];

export interface BrowserToolSettings {
  enabled: boolean;
  /** The roles that are handed a browser. */
  roles: RoleId[];
  /** `clean`: a fresh, signed-out browser for every agent. `signed_in`: the one profile the owner signed in to, used by one agent at a time. */
  profile: 'clean' | 'signed_in';
  /** Show the browser window while an agent uses it. A signed-in browser is always shown. */
  show: boolean;
}

export interface ToolSettings {
  browser: BrowserToolSettings;
}

export const DEFAULT_TOOLS: ToolSettings = {
  browser: { enabled: false, roles: ['persona_tester', 'ux_tester', 'tester', 'pentester'], profile: 'clean', show: false },
};

/** The coding tools the harness knows how to hand a browser to. Checked against each tool's own help output. */
export const TOOL_AGENTS: Record<ToolId, AgentId[]> = { browser: ['claude', 'codex', 'mock'] };

/** Coding tools that can be told to withhold a single action of a tool. Only these are trusted with the signed-in browser, whose guard one action could lift. */
export const CAN_WITHHOLD_ACTIONS: AgentId[] = ['claude', 'mock'];

/** Coding tools that can be handed the "ask the owner" tool: it must be able to wait several minutes for a person, which was checked for these only. */
export const CAN_ASK_OWNER: AgentId[] = ['claude', 'mock'];

/** Does a list of site names cover this one? A name covers itself and everything under it: example.com covers www.example.com. */
export const covers = (sites: string[], host: string): boolean => sites.some((s) => host === s || host.endsWith(`.${s}`));

/** Addresses that look like a sign-in page. A page count that is all sign-in pages means nothing was really seen. */
export const looksLikeSignIn = (path: string): boolean => /(^|\/)(login|log-in|signin|sign-in|sign_in|signup|authwall|checkpoint|uas|sso|oauth|auth)(\/|$|\.|-)/i.test(path);

export const TOOL_INFO: Record<ToolId, { title: string; what: string }> = {
  browser: { title: 'A real browser', what: 'The agent opens pages, reads them, clicks, types and takes pictures, in a browser the harness starts for it.' },
};

/** A site name as the browser sees it: lower case, no address parts around it. Returns undefined if it is not a plain host name. */
export function cleanHost(input: string): string | undefined {
  const text = input.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(text) ? text : undefined;
}
