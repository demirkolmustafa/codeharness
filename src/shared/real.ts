import { CAN_WITHHOLD_ACTIONS, covers, DEFAULT_TOOLS, TOOL_AGENTS } from './tools.ts';
import type { AgentId, Project, RealPlace, RealResult, RealVisit, RoleId, RunVisit, Settings } from './types.ts';

// The real thing.
//
// A product that works with sites and services outside this computer can pass
// every test the team wrote and still not work, because those tests run against
// copies the team made itself. These helpers answer, in one place and the same
// way for the engine and for the screens: can the team get to a real place at
// all, what did the harness itself count there, and for each approved example,
// was it shown on the real thing or only on a copy.

/** The role that goes and looks at the real places: before building, and with the finished product. */
export const REAL_ROLE: RoleId = 'tester';

const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode', mock: 'the simulated agent' };

export interface Reach {
  /** The team can get there with what it has been given. */
  can: boolean;
  /** It can get there, but its browser is signed out, and this place shows what the product needs only to someone signed in. */
  signedOut?: boolean;
  /** What stands in the way: the browser is switched off, the tester's coding tool cannot be handed one, or a key is not stored. */
  missing?: 'browser' | 'agent' | 'keys';
  /** In words for the owner: what the team can or cannot do there, and why. */
  say: string;
  /** What the owner can do about it. */
  fix?: string;
}

/**
 * Can the team reach this place with what the owner has given it? Worked out
 * from the settings, so it is a forecast: what really happened is counted
 * afterwards by the guard on the browser.
 */
export function reach(place: RealPlace, settings: Pick<Settings, 'tools' | 'roles'>, storedKeys: string[], demo = false): Reach {
  const lacking = place.keys.filter((k) => !storedKeys.includes(k));
  const keyWords = lacking.length ? `${lacking.length === 1 ? 'The key' : 'The keys'} ${lacking.join(', ')} ${lacking.length === 1 ? 'is' : 'are'} not stored` : '';
  if (place.kind === 'service') {
    if (lacking.length) return { can: false, missing: 'keys', say: `${keyWords}, so the team cannot call this service for real.`, fix: 'Store the key in the locked field below. The steps beside it say where to get one.' };
    return { can: true, say: place.keys.length ? 'The team can call this service with the key you stored.' : 'The team can call this service; it needs no key.' };
  }
  const browser = settings.tools?.browser ?? DEFAULT_TOOLS.browser;
  const agent: AgentId = demo ? 'mock' : settings.roles[REAL_ROLE].agent;
  if (!browser.enabled || !browser.roles.includes(REAL_ROLE)) {
    return { can: false, missing: 'browser', say: 'The team has no browser, so it cannot open this site.', fix: 'Switch the browser on for the testers. It is one click here, and can be changed under Agents & settings.' };
  }
  if (!TOOL_AGENTS.browser.includes(agent)) {
    return { can: false, missing: 'agent', say: `The tester works with ${NAMES[agent] ?? agent}, and the harness cannot hand that tool a browser yet.`, fix: 'Under Agents & settings, give the QA engineer role to Claude Code or Codex.' };
  }
  if (browser.profile === 'signed_in' && !CAN_WITHHOLD_ACTIONS.includes(agent)) {
    return { can: false, missing: 'agent', say: `The signed-in browser is only handed to Claude Code, and the tester works with ${NAMES[agent] ?? agent}.`, fix: 'Under Agents & settings, give the QA engineer role to Claude Code, or use the clean browser.' };
  }
  const keysNote = lacking.length ? ` ${keyWords}.` : '';
  if (place.signIn && browser.profile !== 'signed_in') {
    return { can: true, signedOut: true, say: `The team can open this site, but its browser is signed out. It will see what a visitor without an account sees, which is not what the product needs.${keysNote}`, fix: 'Under Agents & settings → Tools, choose "One you signed in to" and sign in there with an account made for testing.' };
  }
  return { can: true, say: `The team can open this site${browser.profile === 'signed_in' ? ' in the browser you signed in to' : ''}.${keysNote}` };
}

/** What the guard on the browser counted on one place's own site, over the runs of one visit. */
export function countFor(place: Pick<RealPlace, 'host'>, visits: RunVisit[]): { pages: number; walls: number; blocked: number; changes: number } {
  const total = { pages: 0, walls: 0, blocked: 0, changes: 0 };
  if (!place.host) return total;
  for (const v of visits) {
    if (!covers([place.host], v.host)) continue;
    total.pages += v.pages;
    total.walls += v.walls;
    total.blocked += v.blocked;
    total.changes += v.changes;
  }
  return total;
}

/** How far one place was really seen, from the harness's own count where there is one. */
export type Seen = 'real' | 'walls' | 'reported' | 'no';
export function seen(place: RealPlace, result: RealResult | undefined): Seen {
  if (!result?.reached) return 'no';
  // A service is called from a program, not opened in the browser: there is nothing for the guard to count.
  if (place.kind === 'service' || !place.host) return 'reported';
  if (result.pages > 0 && result.walls >= result.pages) return 'walls';
  return result.pages > 0 ? 'real' : 'no';
}

export interface ExampleProof {
  /** The places outside this computer this example depends on. Empty when it needs none. */
  places: RealPlace[];
  /** What the check of the finished product on the real thing showed for it, place by place. */
  live: { place: RealPlace; result: 'worked' | 'failed' | 'not_tried'; note?: string; at: string }[];
  /** `none`: needs nothing outside. `real`: worked on every real place it needs. `failed`: failed on one. `copy`: shown on copies only. */
  verdict: 'none' | 'real' | 'failed' | 'copy';
}

/** For one approved example: was it shown on the real thing, or only on a copy the team made? */
export function proofOf(project: Pick<Project, 'real'>, exampleId: string): ExampleProof {
  const places = (project.real?.places ?? []).filter((p) => p.examples.includes(exampleId));
  const visit: RealVisit | undefined = project.real?.live;
  const live = places.flatMap((place) => {
    const r = visit?.places.find((x) => x.id === place.id);
    const e = r?.reached ? r.examples?.find((x) => x.id === exampleId) : undefined;
    return e && visit ? [{ place, result: e.result, note: e.note, at: visit.at }] : [];
  });
  const verdict: ExampleProof['verdict'] = places.length === 0 ? 'none' : live.some((l) => l.result === 'failed') ? 'failed' : live.length === places.length && live.every((l) => l.result === 'worked') ? 'real' : 'copy';
  return { places, live, verdict };
}

/** One line for the whole project: how much of it was shown on the real thing. */
export function realSummary(project: Pick<Project, 'real' | 'examples'>): { kind: 'unknown' | 'none' | 'real' | 'part' | 'copy' | 'failed'; say: string } {
  const real = project.real;
  if (!real) return { kind: 'unknown', say: 'Nobody has yet listed what this product needs outside this computer.' };
  const places = real.places.filter((p) => p.check);
  if (real.places.length === 0) return { kind: 'none', say: 'This product needs nothing outside this computer, so its tests and testers used the real thing.' };
  if (places.length === 0) return { kind: 'copy', say: 'You chose not to have any real place checked. Everything was shown on copies the team made.' };
  const live = real.live;
  if (!live?.ran) return { kind: 'copy', say: live?.why ? `Not checked on the real thing: ${live.why}` : 'Not checked on the real thing yet. So far everything was shown on copies the team made.' };
  const results = places.map((p) => ({ p, r: live.places.find((x) => x.id === p.id) }));
  const got = results.filter(({ p, r }) => seen(p, r) === 'real' || seen(p, r) === 'reported');
  if (got.some(({ r }) => r?.result === 'fails')) return { kind: 'failed', say: 'Checked on the real thing, and it does not work there yet.' };
  if (got.length === 0) return { kind: 'copy', say: 'The team tried, but could not get to any of the real places. Everything was shown on copies the team made.' };
  if (got.length < places.length || got.some(({ r }) => r?.result === 'partly')) return { kind: 'part', say: `Checked on ${got.length} of ${places.length} real places${got.some(({ r }) => r?.result === 'partly') ? ', and it works there in part' : ''}.` };
  return { kind: 'real', say: `Checked on the real thing: it works on ${places.length === 1 ? 'the one real place' : `all ${places.length} real places`} it depends on.` };
}
