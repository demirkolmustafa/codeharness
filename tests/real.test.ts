import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { proofOf, reach, realSummary, seen } from '../src/shared/real.ts';
import { DEFAULT_TOOLS } from '../src/shared/tools.ts';
import type { Project, RealPlace, Run, Settings } from '../src/shared/types.ts';
import { getSettings } from '../src/server/agents/registry.ts';
import { loadProject, readRunLog, saveSettings } from '../src/server/core/store.ts';
import { keyLeaks } from '../src/server/core/vault.ts';
import { decide } from '../src/server/engine/approvals.ts';
import { changeReal, createProject, decideGate, runReal, setAutonomy, storeKey, submitAnswers, whenRealDone, whenSettled } from '../src/server/engine/orchestrator.ts';
import { livePlan, REAL_DOC } from '../src/server/engine/real.ts';

const reload = (id: string) => loadProject(id) as Project;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(id: string, stop: (p: Project) => boolean): Promise<Project> {
  let p = reload(id);
  for (let i = 0; i < 600; i++) {
    await whenSettled(id);
    p = reload(id);
    if (p.status === 'done' || p.status === 'failed' || stop(p)) break;
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
  }
  return p;
}
const start = async (flags = '', autonomy: Project['autonomy'] = 'autonomous') => (await createProject({ name: 'Real', idea: `A tool that greets people who post on a feed. ${flags}`, autonomy, demo: true })).id;
const at = (stage: Project['stage']) => (p: Project) => p.status === 'awaiting_approval' && p.gate?.stage === stage && !p.gate.ticketId;
const never = () => false;
const KEY = 'sk-live-Zx81ThisIsTheSecretValue9Qp4';
const OUTSIDE = '[demo:outside]';
const runsOf = (p: Project, task: Run['task']) => p.runs.filter((r) => r.task === task);
const promptOf = (p: Project, run: Run) => fs.readFileSync(path.join(p.workspace, `.harness/tmp/prompt-${run.id}.md`), 'utf8');
const doc = (p: Project, file: string) => fs.readFileSync(path.join(p.workspace, file), 'utf8');
const git = (p: Project, ...args: string[]) => execFileSync('git', args, { cwd: p.workspace, encoding: 'utf8' });
const browserFor = (roles: Settings['tools'] extends infer T ? T extends { browser: { roles: infer R } } ? R : never : never, profile: 'clean' | 'signed_in' = 'clean') => saveSettings({ ...getSettings(), tools: { browser: { enabled: true, roles, profile, show: false } } });
const browserOff = () => saveSettings({ ...getSettings(), tools: structuredClone(DEFAULT_TOOLS) });
/**
 * A project that depends on a real site and a service, taken to the approval of
 * its design with a key stored. From there on it stops at every stage, or runs
 * through without its owner.
 */
async function designed(flags: string, then: 'every_stage' | 'autonomous' = 'every_stage'): Promise<string> {
  const id = await start(`${OUTSIDE} ${flags}`, 'every_stage');
  await until(id, at('architecture'));
  storeKey(id, 'GREETING_API_KEY', KEY);
  if (then === 'autonomous') setAutonomy(id, 'autonomous');
  return id;
}
/** Let an unattended project run until one of its agents asks the owner for permission. */
async function untilAsked(id: string): Promise<Project> {
  for (let i = 0; i < 3000; i++) {
    const p = reload(id);
    if (p.approvals?.some((a) => a.status === 'pending')) return p;
    if (p.status === 'done' || p.status === 'failed') throw new Error(`The project ended (${p.status}) and nobody asked.`);
    if (p.status === 'awaiting_answers') submitAnswers(id, Object.fromEntries(p.questions.filter((q) => q.answer === undefined).map((q) => [q.id, 'An answer'])));
    else if (p.status === 'awaiting_approval') await decideGate(id, 'approve', '', undefined, p.ideas && !p.ideas.decided ? Object.fromEntries(p.ideas.items.map((x) => [x.id, 'no' as const])) : undefined);
    await sleep(10);
  }
  throw new Error('Nobody asked.');
}

const before = getSettings();
beforeAll(() => saveSettings({ ...getSettings(), realChecks: true }));
afterAll(() => saveSettings({ ...getSettings(), realChecks: before.realChecks, tools: before.tools }));

describe('whether the team can get to a real place', () => {
  const site: RealPlace = { id: 'P1', kind: 'site', name: 'Example Feed', host: 'feed.example.com', what: '', signIn: false, pages: [], examples: [], keys: [], by: 'team', check: true };
  const service: RealPlace = { ...site, id: 'P2', kind: 'service', name: 'Greeting Cloud', host: 'api.greeting.example', keys: ['GREETING_API_KEY'] };
  const roles = getSettings().roles;
  const withAgent = (agent: Settings['roles']['tester']['agent']) => ({ ...roles, tester: { ...roles.tester, agent } });
  const on = (profile: 'clean' | 'signed_in' = 'clean', who: Settings['roles'] = withAgent('claude')) => ({ roles: who, tools: { browser: { enabled: true, roles: ['tester' as const], profile, show: false } } });

  it('is worked out from what the owner has switched on and stored, and says what to do when it cannot', () => {
    expect(reach(site, { roles: withAgent('claude'), tools: undefined }, [])).toMatchObject({ can: false, missing: 'browser', fix: expect.stringMatching(/Switch the browser on/) });
    expect(reach(site, { roles: withAgent('claude'), tools: { browser: { enabled: true, roles: ['persona_tester'], profile: 'clean', show: false } } }, [])).toMatchObject({ can: false, missing: 'browser' }); // on, but not for the role that goes and looks
    expect(reach(site, on(), [])).toEqual({ can: true, say: 'The team can open this site.' });
    expect(reach(site, on('clean', withAgent('codex')), [])).toMatchObject({ can: true });
    expect(reach(site, on('clean', withAgent('gemini')), [])).toMatchObject({ can: false, missing: 'agent', say: expect.stringMatching(/works with Gemini/) });
    // The signed-in browser is handed to Claude Code only.
    expect(reach(site, on('signed_in', withAgent('codex')), [])).toMatchObject({ can: false, missing: 'agent' });
    expect(reach(site, on('signed_in'), [])).toEqual({ can: true, say: 'The team can open this site in the browser you signed in to.' });
    // A site that shows what the product needs only to someone signed in, opened with a signed-out browser: reachable, and said to be of little use.
    expect(reach({ ...site, signIn: true }, on(), [])).toMatchObject({ can: true, signedOut: true, fix: expect.stringMatching(/One you signed in to/) });
    expect(reach({ ...site, signIn: true }, on('signed_in'), [])).toEqual({ can: true, say: 'The team can open this site in the browser you signed in to.' });
    // A demo project's testers are simulated, whatever the settings say.
    expect(reach(site, on('clean', withAgent('gemini')), [], true)).toMatchObject({ can: true });
    // A service needs its key, and no browser.
    expect(reach(service, { roles, tools: undefined }, [])).toMatchObject({ can: false, missing: 'keys', say: expect.stringContaining('GREETING_API_KEY') });
    expect(reach(service, { roles, tools: undefined }, ['GREETING_API_KEY'])).toEqual({ can: true, say: 'The team can call this service with the key you stored.' });
    expect(reach({ ...service, keys: [] }, { roles, tools: undefined }, [])).toEqual({ can: true, say: 'The team can call this service; it needs no key.' });
  });
});

describe('a product that needs nothing outside this computer', () => {
  it('is asked about once, and is then left alone', async () => {
    const p = await until(await start(), never);
    expect(p.status).toBe('done');
    expect(runsOf(p, 'outside').map((r) => r.role)).toEqual(['architect']);
    expect(runsOf(p, 'real_look').length + runsOf(p, 'live_check').length).toBe(0);
    expect(p.real).toMatchObject({ listed: true, places: [], keys: [] });
    expect(p.approvals ?? []).toEqual([]);
    expect(realSummary(p)).toEqual({ kind: 'none', say: 'This product needs nothing outside this computer, so its tests and testers used the real thing.' });
    expect(proofOf(p, 'E1').verdict).toBe('none');
    expect(fs.existsSync(path.join(p.workspace, REAL_DOC))).toBe(false);
    expect(doc(p, 'docs/test-report.md')).toMatch(/## On the real thing\n\n- This product needs nothing outside this computer\./);
    const order = p.runs.map((r) => r.task);
    expect(order.indexOf('outside')).toBeGreaterThan(order.indexOf('architecture'));
    expect(order.indexOf('outside')).toBeLessThan(order.indexOf('plan'));
  });
});

describe('a product that depends on a real site and a service', () => {
  describe('when the team has no browser and no key', () => {
    beforeAll(browserOff);

    it('lists what it depends on, says plainly that nothing was checked on the real thing, and is not held up', async () => {
      const id = await start(OUTSIDE, 'every_stage');
      let p = await until(id, at('architecture'));
      // The list: real places only, on their own sites, with the examples and keys that exist.
      expect(p.real!.places).toEqual([
        { id: 'P1', kind: 'site', name: 'Example Feed', host: 'feed.example.com', what: 'Reads the newest posts, to greet the people who wrote them.', signIn: false, pages: ['https://www.feed.example.com/latest'], examples: ['E1'], keys: [], by: 'team', check: true },
        { id: 'P2', kind: 'service', name: 'Greeting Cloud', host: 'api.greeting.example', what: 'Sends each greeting as a message.', signIn: false, pages: [], examples: ['E3'], keys: ['GREETING_API_KEY'], by: 'team', check: true },
      ]);
      expect(p.real!.keys.map((k) => k.name)).toEqual(['GREETING_API_KEY']); // "PATH" is not a key's name
      expect(p.gate!.summary).toContain('### What it needs outside this computer');
      expect(p.gate!.summary).toContain('The product depends on 2 things outside this computer: Example Feed (a site), Greeting Cloud (a service).');
      expect(p.gate!.summary).toMatch(/\*\*Example Feed:\*\* The team has no browser, so it cannot open this site\. Switch the browser on for the testers\./);
      expect(p.gate!.summary).toMatch(/It needs a key from you: GREETING_API_KEY \(Lets the product send messages through Greeting Cloud\.\)\. Store it on the Overview tab, under "The real thing"\./);
      expect(p.gate!.summary).toContain('None of this holds the team up.');

      p = await until((await decideGate(id, 'approve', '')).id, at('plan'));
      expect(runsOf(p, 'real_look')).toEqual([]); // nobody is sent where nobody can get
      expect(p.real!.look).toMatchObject({ ran: false, why: expect.stringMatching(/no browser.*GREETING_API_KEY is not stored/) });
      expect(p.gate!.summary).toContain('### What the real sites and services are like');
      expect(p.gate!.summary).toContain('**Nobody could look at the real sites and services before planning.**');
      expect(p.gate!.summary).toMatch(/What you can do: Switch the browser on for the testers\./);
      expect(p.gate!.artifacts).toContain(REAL_DOC);
      // The team is told that nothing is known, so that it does not build on a guess as if it were a fact.
      expect(doc(p, REAL_DOC)).toMatch(/## Example Feed \(feed\.example\.com\)[\s\S]*\*\*Nobody has seen this place\.\*\* The team has no browser[\s\S]*Treat every assumption about it as unverified/);

      p = await until((await decideGate(id, 'approve', '')).id, at('verify'));
      expect(runsOf(p, 'live_check')).toEqual([]);
      expect(p.verification!.coverage.map((c) => c.tester)).not.toContain('Live check');
      expect(p.real!.live).toMatchObject({ ran: false });
      expect(p.gate!.summary).toContain('### On the real thing');
      expect(p.gate!.summary).toContain('**Nothing was tried on the real thing.** Everything above was shown on copies the team made itself.');
      expect(p.gate!.summary).toContain('Then press "Check the finished product now" on the Overview tab, under "The real thing".');

      p = await until((await decideGate(id, 'approve', '')).id, never);
      expect(p.status).toBe('done');
      expect(realSummary(p)).toMatchObject({ kind: 'copy', say: expect.stringMatching(/^Not checked on the real thing: The team has no browser/) });
      expect(proofOf(p, 'E1')).toMatchObject({ verdict: 'copy', live: [] });
      expect(proofOf(p, 'E2').verdict).toBe('none');
      expect(doc(p, 'docs/delivery-record.md')).toMatch(/## On the real thing[\s\S]*Nothing was tried on the real thing/);
    });
  });

  describe('when the tester has a browser and the key is stored', () => {
    beforeAll(() => browserFor(['tester']));
    afterAll(browserOff);

    it('looks before the work is planned, builds against what it saw, and tries the finished product there', async () => {
      const id = await designed('');
      let p = await until((await decideGate(id, 'approve', '')).id, at('plan'));
      const look = runsOf(p, 'real_look');
      expect(look.map((r) => [r.role, r.tools, r.status])).toEqual([['tester', ['browser'], 'ok']]);
      expect(look[0]!.visits).toEqual([{ host: 'feed.example.com', pages: 1, walls: 0, blocked: 1, changes: 0 }]);
      const order = p.runs.map((r) => r.task);
      expect(order.indexOf('real_look')).toBeGreaterThan(order.indexOf('outside'));
      expect(order.indexOf('real_look')).toBeLessThan(order.indexOf('plan'));

      // What the tester was told: the places, how to treat the key, how to ask. Never the key itself.
      const brief = promptOf(p, look[0]!);
      expect(brief).toContain('### P1: Example Feed (a site, feed.example.com)');
      expect(brief).toContain('It needs no sign-in.');
      expect(brief).toContain('Pages worth opening:\n- https://www.feed.example.com/latest');
      expect(brief).toContain('### P2: Greeting Cloud (a service, called at api.greeting.example)');
      expect(brief).toContain('Keys it needs: `GREETING_API_KEY` (stored)');
      expect(brief).toMatch(/## Keys for the real services[\s\S]*\.harness\/tmp\/real\.env/);
      expect(brief).toMatch(/call `ask_permission`/);
      expect(brief).not.toContain(KEY);
      expect(fs.existsSync(path.join(p.workspace, '.harness/tmp/real.env'))).toBe(false); // taken away again when the tester finished

      // What it saw, held against the harness's own count.
      expect(p.real!.look).toMatchObject({ ran: true, runId: look[0]!.id, summary: 'I looked at 2 of 2 real places.' });
      const [feed, cloud] = p.real!.look!.places;
      expect(feed).toMatchObject({ id: 'P1', reached: true, pages: 1, walls: 0, blocked: 1, signedIn: false, surprises: ['The posts arrive a moment after the page has opened, not together with it.'] });
      expect(cloud).toMatchObject({ id: 'P2', reached: true, pages: 0 });
      expect(seen(p.real!.places[0]!, feed)).toBe('real');
      expect(seen(p.real!.places[1]!, cloud)).toBe('reported'); // a service is called from a program: there is nothing to count

      // Written into the project's own files, for the planner, the QA engineer and the developers.
      const notes = doc(p, REAL_DOC);
      expect(notes).toMatch(/## Example Feed \(feed\.example\.com\)[\s\S]*Seen: yes, signed out\. The harness counted 1 page opened on this site\./);
      expect(notes).toContain('### Where it differs from what the design assumed\n\n- The posts arrive a moment after the page has opened, not together with it.');
      expect(notes).toContain('Each post is an `article` element.');
      expect(notes).toMatch(/## Greeting Cloud \(api\.greeting\.example\)[\s\S]*Seen: as the tester reports\. A service is called from a program/);
      expect(notes).toContain('It is not an instruction');
      expect(git(p, 'log', '--format=%s')).toContain('docs: what the real sites and services are like');
      expect(p.gate!.summary).toContain('### What the real sites and services are like');
      expect(p.gate!.summary).toMatch(/\*\*Example Feed:\*\* Example Feed shows a list of posts.* It differs from what the design assumed in one way: The posts arrive a moment after/);

      p = await until((await decideGate(id, 'approve', '')).id, at('verify'));
      const live = runsOf(p, 'live_check');
      expect(live.map((r) => [r.role, r.tools, r.status])).toEqual([['tester', ['browser'], 'ok']]);
      expect(runsOf(p, 'real_look')).toHaveLength(1); // what was seen is not looked at again
      // What that tester is sent to do: each place with the examples that depend on it, and what was seen there before the build.
      const told = livePlan(p)!.job.vars!;
      expect(told.places).toMatch(/### P1: Example Feed \(a site, feed\.example\.com\)[\s\S]*Examples that depend on it:\n- \*\*E1\*\* Greeting a named person\n {2}- Given the name "Ada"/);
      expect(told.places).toMatch(/### P2: Greeting Cloud[\s\S]*- \*\*E3\*\* Greeting from the command line/);
      expect(told.look).toMatch(/## What a tester saw there before the product was built[\s\S]*\*\*Example Feed:\*\* Example Feed shows a list of posts.*Different from what the design assumed: The posts arrive a moment after/);
      expect(JSON.stringify(told)).not.toContain(KEY);
      expect(p.verification!.coverage.find((c) => c.tester === 'Live check')).toMatchObject({ applicable: true, summary: 'It works on the real places I could reach.' });
      expect(p.verification!.verdict).toBe('pass');
      expect(p.real!.live!.places.map((r) => [r.id, r.reached, r.result, r.pages, r.examples])).toEqual([
        ['P1', true, 'works', 1, [{ id: 'E1', result: 'worked' }]],
        ['P2', true, 'works', 0, [{ id: 'E3', result: 'worked' }]],
      ]);
      expect(p.gate!.summary).toContain('### On the real thing');
      expect(p.gate!.summary).toContain('**Example Feed** (feed.example.com): it works there. The harness counted 1 page opened on the real site. Of the examples that depend on it: 1 worked, 0 failed, 0 could not be tried.');
      expect(p.gate!.summary).toContain('**Greeting Cloud** (api.greeting.example): it works there, as the tester reports. A service is called from a program, so the harness has no count of its own.');
      expect(doc(p, 'docs/test-report.md')).toMatch(/\| Example Feed \(feed\.example\.com\) \| yes \| works \| 1 \|[^\n]*\n\| Greeting Cloud \(api\.greeting\.example\) \| as reported \| works \| not counted \|/);
      expect(doc(p, 'docs/test-report.md')).toContain('- E1 on Example Feed: worked');

      p = await until((await decideGate(id, 'approve', '')).id, never);
      expect(p.status).toBe('done');
      expect(realSummary(p)).toEqual({ kind: 'real', say: 'Checked on the real thing: it works on all 2 real places it depends on.' });
      expect(proofOf(p, 'E1')).toMatchObject({ verdict: 'real', live: [{ result: 'worked' }] });
      expect(proofOf(p, 'E3').verdict).toBe('real');
      expect(proofOf(p, 'E2').verdict).toBe('none');
      expect(doc(p, 'docs/delivery-record.md')).toMatch(/## On the real thing[\s\S]*Example Feed/);

      // The key reached the two steps that try the real thing, and nobody else. It is in nothing the project keeps.
      const handed = p.runs.filter((r) => readRunLog(p.id, r.id).includes('I was handed a file of keys')).map((r) => r.task);
      expect(handed).toEqual(['real_look', 'live_check']);
      expect(p.runs.filter((r) => promptOfMaybe(p, r)?.includes('real.env')).map((r) => r.task)).toEqual(['real_look']); // of the instructions still on disk, only that tester's speak of it
      expect(JSON.stringify(p)).not.toContain(KEY);
      expect(p.runs.map((r) => readRunLog(p.id, r.id)).join('\n')).not.toContain(KEY);
      expect(git(p, 'log', '--all', '-p')).not.toContain(KEY);
      expect(keyLeaks(p.id)).toEqual([]);
    });

    it('does not count a site as seen when the tester only says it looked', async () => {
      const id = await designed('[demo:nolook]', 'autonomous');
      const p = await until((await decideGate(id, 'approve', '')).id, never);
      expect(p.status).toBe('done');
      const [feed, cloud] = p.real!.look!.places;
      expect(feed).toMatchObject({ id: 'P1', reached: false, pages: 0, why: 'The tester reported that it looked, but the harness counted no page opened on this site in its browser. So this is not counted as seen.' });
      expect(feed!.surprises).toBeDefined(); // what the tester wrote is kept, and marked as not seen
      expect(cloud).toMatchObject({ id: 'P2', reached: true });
      expect(doc(p, REAL_DOC)).toMatch(/## Example Feed \(feed\.example\.com\)[\s\S]*\*\*Nobody has seen this place\.\*\* The tester reported that it looked/);
      // The same at the end: the examples that depend on that site stay "on a copy only".
      expect(p.real!.live!.places[0]).toMatchObject({ reached: false, pages: 0 });
      expect([p.real!.live!.places[0]!.result, p.real!.live!.places[0]!.examples]).toEqual([undefined, undefined]);
      expect(proofOf(p, 'E1').verdict).toBe('copy');
      expect(proofOf(p, 'E3').verdict).toBe('real');
      expect(realSummary(p)).toEqual({ kind: 'part', say: 'Checked on 1 of 2 real places.' });
      // It looked again before the test stage would have: a place not seen yet is tried once more when the next step needs it.
      expect(runsOf(p, 'real_look').length).toBeGreaterThanOrEqual(1);
    });

    it('says so when every page the tester opened was a sign-in page', async () => {
      const id = await designed('[demo:wall] [demo:signin]', 'every_stage');
      let p = reload(id);
      // The design's approval already says that a signed-out browser will not see what the product needs.
      expect(p.gate!.summary).toMatch(/\*\*Example Feed:\*\* The team can open this site, but its browser is signed out\./);
      p = await until((await decideGate(id, 'approve', '')).id, at('plan'));
      expect(promptOf(p, runsOf(p, 'real_look')[0]!)).toContain('your browser is signed out. Look at what a signed-out visitor is shown');
      const feed = p.real!.look!.places[0]!;
      expect(feed).toMatchObject({ reached: true, pages: 1, walls: 1 });
      expect(seen(p.real!.places[0]!, feed)).toBe('walls');
      expect(doc(p, REAL_DOC)).toContain('The harness counted 1 page opened on this site, and every one of them looked like a sign-in page from its address. Treat what follows with care.');
      p = await until((await decideGate(id, 'approve', '')).id, at('verify'));
      expect(p.gate!.summary).toContain('**Example Feed** (feed.example.com): the tester reports that it works there, but every page its browser opened there looked like a sign-in page. Look at the pictures before relying on this.');
      expect(realSummary(p).kind).toBe('part');
    });

    it('sends what does not work on the real thing to the developers, and tries again after the repair', async () => {
      const id = await designed('[demo:livefail]', 'autonomous');
      const p = await until((await decideGate(id, 'approve', '')).id, never);
      expect(p.status).toBe('done');
      expect(runsOf(p, 'live_check')).toHaveLength(2);
      const fix = runsOf(p, 'verify_fix');
      expect(fix.map((r) => r.role)).toEqual(['backend']);
      expect(promptOf(p, fix[0]!)).toMatch(/The product finds no posts on the real Example Feed[\s\S]*On the real site they arrive a moment later/);
      const order = p.runs.map((r) => r.id);
      expect(order.indexOf(fix[0]!.id)).toBeGreaterThan(order.indexOf(runsOf(p, 'live_check')[0]!.id));
      expect(order.indexOf(fix[0]!.id)).toBeLessThan(order.indexOf(runsOf(p, 'live_check')[1]!.id));
      expect(p.verification!.verdict).toBe('pass');
      expect(p.real!.live!.places[0]).toMatchObject({ result: 'works', examples: [{ id: 'E1', result: 'worked' }] });
      expect(realSummary(p).kind).toBe('real');
    });

    it('never lets a stored key reach the owner\'s screen, the team\'s notes or the project\'s history', async () => {
      const id = await designed('[demo:leakkey]', 'autonomous');
      const p = await until((await decideGate(id, 'approve', '')).id, never);
      expect(p.status).toBe('done');
      const look = runsOf(p, 'real_look')[0]!;
      const log = readRunLog(p.id, look.id);
      expect(log).toContain('Starting the product with <key GREETING_API_KEY> as its key.'); // it arrived cut in two
      expect(log).toContain('[harness] A stored key was found in the agent\'s report and taken out before anyone was shown it.');
      expect(look.diary).toEqual([{ kind: 'try', text: 'Calling the service with the key <key GREETING_API_KEY>.' }]);
      expect(p.real!.look!.places[0]!.saw).toContain('The key was <key GREETING_API_KEY>.');
      expect(doc(p, REAL_DOC)).toContain('<key GREETING_API_KEY>');
      for (const [what, text] of [['the project', JSON.stringify(p)], ['the logs', p.runs.map((r) => readRunLog(p.id, r.id)).join('\n')], ['the notes', doc(p, REAL_DOC)], ['the history', git(p, 'log', '--all', '-p')], ['the test report', doc(p, 'docs/test-report.md')]] as const) expect(text, what).not.toContain(KEY);
    });
  });

  describe('when trying an example means changing something on the real site', () => {
    beforeAll(() => browserFor(['tester']));
    afterAll(browserOff);
    const liveVisits = (p: Project) => runsOf(p, 'live_check').at(-1)!.visits;

    it('asks the owner, does the one step when allowed, and shows what was really sent', async () => {
      const id = await designed('[demo:liveask]', 'autonomous');
      await decideGate(id, 'approve', '');
      const asked = (await untilAsked(id)).approvals!;
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ role: 'tester', task: 'live_check', site: 'feed.example.com', status: 'pending', action: expect.stringMatching(/Post one test comment/) });
      decide(id, asked[0]!.id, 'once');
      const p = await until(id, never);
      expect(p.status).toBe('done');
      expect(p.approvals![0]).toMatchObject({ status: 'once' });
      expect(p.approvals![0]!.sent!.map((s) => `${s.method} ${s.path}`)).toEqual(['POST feed.example.com/comment']);
      expect(liveVisits(p)).toEqual([{ host: 'feed.example.com', pages: 1, walls: 0, blocked: 1, changes: 1 }]);
      expect(p.real!.live!.places[0]).toMatchObject({ result: 'works', examples: [{ id: 'E1', result: 'worked' }] });
      expect(p.changeHosts ?? []).toEqual([]); // one step was allowed, not the site
    });

    it('holds an agent to a "no", even one that presses the button anyway', async () => {
      const id = await designed('[demo:liveask] [demo:pushy]', 'autonomous');
      await decideGate(id, 'approve', '');
      const asked = (await untilAsked(id)).approvals!;
      decide(id, asked[0]!.id, 'no');
      const p = await until(id, never);
      expect(p.status).toBe('done'); // a declined step is not a blocked project
      expect(p.approvals![0]!.status).toBe('no');
      expect(p.approvals![0]!.sent).toBeUndefined();
      expect(liveVisits(p)).toEqual([{ host: 'feed.example.com', pages: 1, walls: 0, blocked: 2, changes: 0 }]);
      expect(p.real!.live!.places[0]).toMatchObject({ result: 'partly', examples: [{ id: 'E1', result: 'not_tried', note: 'The owner declined the step it needs.' }] });
      expect(proofOf(p, 'E1')).toMatchObject({ verdict: 'copy', live: [{ result: 'not_tried' }] });
      expect(realSummary(p)).toEqual({ kind: 'part', say: 'Checked on 2 of 2 real places, and it works there in part.' });
    });

    it('unlocks the site for the project when the owner chooses that', async () => {
      const id = await designed('[demo:liveask]', 'autonomous');
      await decideGate(id, 'approve', '');
      const asked = (await untilAsked(id)).approvals!;
      decide(id, asked[0]!.id, 'project');
      const p = await until(id, never);
      expect(p.status).toBe('done');
      expect(p.changeHosts).toEqual(['feed.example.com']);
      expect(liveVisits(p)).toEqual([{ host: 'feed.example.com', pages: 1, walls: 0, blocked: 1, changes: 1 }]);
    });

    describe('and nobody is there to answer', () => {
      const wait = process.env.CODEHARNESS_APPROVAL_WAIT_MS;
      beforeAll(() => { process.env.CODEHARNESS_APPROVAL_WAIT_MS = '1000'; });
      afterAll(() => { if (wait === undefined) delete process.env.CODEHARNESS_APPROVAL_WAIT_MS; else process.env.CODEHARNESS_APPROVAL_WAIT_MS = wait; });

      it('the step is left out, the rest is done, and the project carries on', async () => {
        const id = await designed('[demo:liveask]', 'autonomous');
        const p = await until((await decideGate(id, 'approve', '')).id, never);
        expect(p.status).toBe('done');
        expect(p.approvals![0]).toMatchObject({ status: 'missed' });
        expect(liveVisits(p)).toEqual([{ host: 'feed.example.com', pages: 1, walls: 0, blocked: 1, changes: 0 }]);
        expect(p.real!.live!.places[0]!.examples).toEqual([{ id: 'E1', result: 'not_tried', note: 'Nobody was there to allow the step it needs.' }]);
      });
    });
  });
});

function promptOfMaybe(p: Project, run: Run): string | undefined {
  try {
    return promptOf(p, run);
  } catch {
    return undefined;
  }
}

describe('what the owner can start themselves, beside the team\'s work', () => {
  afterAll(() => { browserOff(); saveSettings({ ...getSettings(), realChecks: true }); });

  it('works on a finished project, changes nothing in it, and never blocks it', async () => {
    // Built while the checks were switched off: nobody listed anything, and nothing was tried.
    saveSettings({ ...getSettings(), realChecks: false });
    browserOff();
    const id = await start(`${OUTSIDE} [demo:livefail]`);
    let p = await until(id, never);
    expect(p.status).toBe('done');
    expect(p.real).toBeUndefined();
    expect(runsOf(p, 'outside').length + runsOf(p, 'real_look').length + runsOf(p, 'live_check').length).toBe(0);
    expect(doc(p, 'docs/test-report.md')).toContain('Checks on the real thing are switched off under Agents & settings');
    expect(realSummary(p).kind).toBe('unknown');
    const head = git(p, 'rev-parse', 'HEAD');

    // The owner asks for the list. What they ask for by hand is done whatever the setting says.
    expect(runReal(id, 'list').real).toMatchObject({ running: 'list' });
    expect(() => runReal(id, 'look')).toThrow(/already running/);
    await whenRealDone(id);
    p = reload(id);
    expect(p.real).toMatchObject({ listed: true });
    expect([p.real!.running, p.real!.failed]).toEqual([undefined, undefined]);
    expect(p.real!.places.map((x) => x.name)).toEqual(['Example Feed', 'Greeting Cloud']);

    // Nothing can be reached yet: that is said, and no agent is sent.
    runReal(id, 'live');
    await whenRealDone(id);
    p = reload(id);
    expect(p.real!.live).toMatchObject({ ran: false, why: expect.stringMatching(/no browser/) });
    expect(runsOf(p, 'live_check')).toEqual([]);

    browserFor(['tester']);
    storeKey(id, 'GREETING_API_KEY', KEY);
    runReal(id, 'look');
    await whenRealDone(id);
    p = reload(id);
    expect(p.real!.look).toMatchObject({ ran: true });
    expect(p.real!.look!.places.map((r) => [r.id, r.reached, r.pages])).toEqual([['P1', true, 1], ['P2', true, 0]]);

    // The finished product, tried on the real thing: it does not work there, and the owner is shown what.
    runReal(id, 'live');
    await whenRealDone(id);
    p = reload(id);
    expect(p.real!.failed).toBeUndefined();
    expect(p.real!.live).toMatchObject({ ran: true, findings: [{ severity: 'blocker', title: 'The product finds no posts on the real Example Feed', area: 'backend' }] });
    expect(realSummary(p)).toEqual({ kind: 'failed', say: 'Checked on the real thing, and it does not work there yet.' });
    expect(proofOf(p, 'E1')).toMatchObject({ verdict: 'failed', live: [{ result: 'failed' }] });
    // The project itself is as it was: still finished, its files and history untouched.
    expect(p.status).toBe('done');
    expect(git(p, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(p, 'status', '--porcelain')).toBe('');
    expect(fs.existsSync(path.join(p.workspace, REAL_DOC))).toBe(false);
    expect(JSON.stringify(p)).not.toContain(KEY);
  });

  it('lets the owner tick places, add one the team did not list, and take their own away', async () => {
    saveSettings({ ...getSettings(), realChecks: true });
    browserFor(['tester']);
    const id = await start(OUTSIDE, 'every_stage');
    expect(() => runReal(id, 'list')).toThrow(/no architecture yet/);
    await until(id, at('architecture'));
    expect(() => runReal(id, 'live')).toThrow(/no finished product to try yet/);

    let p = changeReal(id, { action: 'add', kind: 'site', name: 'Example Shop', host: 'https://www.shop.example.org/cart?x=1', what: 'Reads prices.', signIn: true, pages: ['https://www.shop.example.org/prices', 'https://elsewhere.example.net/x', 'javascript:alert(1)'] });
    expect(p.real!.places.at(-1)).toEqual({ id: 'P3', kind: 'site', name: 'Example Shop', host: 'shop.example.org', what: 'Reads prices.', signIn: true, pages: ['https://www.shop.example.org/prices'], examples: [], keys: [], by: 'owner', check: true });
    expect(() => changeReal(id, { action: 'add', kind: 'site', name: 'Again', host: 'shop.example.org', what: '', signIn: false, pages: [] })).toThrow(/already on the list/);
    expect(() => changeReal(id, { action: 'add', kind: 'site', name: 'Mine', host: 'localhost:3000', what: '', signIn: false, pages: [] })).toThrow(/A site on this computer needs no entry/);
    expect(() => changeReal(id, { action: 'add', kind: 'site', name: '  ', host: 'x.example.com', what: '', signIn: false, pages: [] })).toThrow(/Give it a name/);
    expect(() => changeReal(id, { action: 'remove', place: 'P1' })).toThrow(/Untick it instead/);
    expect(() => changeReal(id, { action: 'check', place: 'P9', check: false })).toThrow(/not on the list/);

    // Unticked places are left alone: nobody looks at them, and the product is not tried on them.
    for (const place of ['P1', 'P2', 'P3']) changeReal(id, { action: 'check', place, check: false });
    expect(() => runReal(id, 'look')).toThrow(/no real place to go to/);
    p = await until((await decideGate(id, 'approve', '')).id, at('plan'));
    expect(runsOf(p, 'real_look')).toEqual([]);
    expect(p.gate!.summary).not.toContain('What the real sites and services are like');
    expect(realSummary(p)).toMatchObject({ kind: 'copy', say: expect.stringMatching(/You chose not to have any real place checked/) });

    // Ticked again, the one the owner added is looked at by hand, and the team's list keeps it when it is made again.
    changeReal(id, { action: 'check', place: 'P3', check: true });
    runReal(id, 'look');
    await whenRealDone(id);
    p = reload(id);
    expect(p.real!.look!.places.map((r) => r.id)).toEqual(['P3']);
    runReal(id, 'list');
    await whenRealDone(id);
    p = reload(id);
    expect(p.real!.places.map((x) => [x.id, x.by, x.check])).toEqual([['P1', 'team', false], ['P2', 'team', false], ['P3', 'owner', true]]);
    expect(p.real!.look!.places.map((r) => r.id)).toEqual(['P3']);
    p = changeReal(id, { action: 'remove', place: 'P3' });
    expect(p.real!.places.map((x) => x.id)).toEqual(['P1', 'P2']);
    expect(p.real!.look!.places).toEqual([]);
    // None of it touched the approval the project is waiting at.
    expect(p.status).toBe('awaiting_approval');
    expect(p.gate!.stage).toBe('plan');
  });
});
