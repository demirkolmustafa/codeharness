import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../src/shared/types.ts';
import { loadProject, visitsFile } from '../src/server/core/store.ts';
import { ask, askAndWait, closeRun, decide, giveUp, mayChange, openRun, siteOf, sweep, wait } from '../src/server/engine/approvals.ts';
import { createProject, recoverInterrupted, whenSettled } from '../src/server/engine/orchestrator.ts';
import { visitsOf } from '../src/server/engine/runner.ts';
import { buildApp } from '../src/server/http/app.ts';
import { OWNER_CALL_MS, ownerServer } from '../src/server/tools/browser.ts';
import { describe as describeForPhone } from '../src/server/notify/describe.ts';
import guard from '../tooling/browser-guard.ts';

const reload = (id: string) => loadProject(id) as Project;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A project that is waiting for its owner's first answers: saved, and with nothing running for it. */
async function quietProject(): Promise<Project> {
  const created = await createProject({ name: 'Asking', idea: 'A tool that greets people.', autonomy: 'every_stage', demo: true });
  await whenSettled(created.id);
  return reload(created.id);
}
const POST = { site: 'feed.example.com', action: 'Post one test comment by pressing "Comment".', why: 'The example cannot be shown without it.' };
let n = 0;
const runId = () => `run-${Date.now().toString(36)}-${++n}`;

describe('an agent asks the owner before it changes something on a real site', () => {
  it('puts a question in front of the owner, waits, and is held to the answer', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');

    // Before anyone has allowed anything, nothing goes out.
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);

    const first = ask(run, token, POST);
    expect(first.status).toBe('pending');
    const asked = reload(project.id).approvals!;
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ runId: run, role: 'tester', task: 'live_check', site: 'feed.example.com', action: POST.action, why: POST.why, status: 'pending', minutes: 5 });
    expect(new Date(asked[0]!.waitsUntil!).getTime()).toBeGreaterThan(Date.now());
    // Asking again for the same site does not put a second card in front of the owner.
    expect(ask(run, token, POST).id).toBe(first.id);
    expect(reload(project.id).approvals).toHaveLength(1);
    // Asking is not permission.
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);

    const answer = wait(run, token, first.id!, 5000);
    const after = decide(project.id, first.id!, 'once', 'Only the one comment.');
    expect(await answer).toMatchObject({ status: 'once', note: 'Only the one comment.' });
    expect(after.approvals![0]).toMatchObject({ status: 'once', note: 'Only the one comment.' });
    expect(new Date(after.approvals![0]!.until!).getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);

    // Allowed: on that site and what belongs to it, for this agent, and nowhere else.
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(true);
    expect(mayChange(run, token, { host: 'www.feed.example.com', method: 'DELETE', path: '/comment/7' })).toBe(true);
    expect(mayChange(run, token, { host: 'example.com', method: 'POST', path: '/x' })).toBe(false);
    expect(mayChange(run, token, { host: 'notfeed.example.com', method: 'POST', path: '/x' })).toBe(false);
    expect(mayChange(run, 'x'.repeat(48), { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
    const other = runId();
    const otherToken = openRun(other, project, 'persona_tester', 'persona_test');
    expect(mayChange(other, otherToken, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
    closeRun(other);

    // What went out under the permission is written onto it, by the harness.
    expect(reload(project.id).approvals![0]!.sent!.map((s) => `${s.method} ${s.path}`)).toEqual(['POST feed.example.com/comment', 'DELETE www.feed.example.com/comment/7']);
    // The owner cannot answer the same question twice.
    expect(() => decide(project.id, first.id!, 'no')).toThrow(/already been answered/);

    // When the agent finishes, what it was allowed ends with it.
    closeRun(run);
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
    expect(new Date(reload(project.id).approvals![0]!.until!).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('answers at once, without the owner, where no person is needed', async () => {
    const project = await quietProject();
    project.changeHosts = ['staging.example.com'];
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    expect(ask(run, token, { ...POST, site: 'http://localhost:3000/page' })).toMatchObject({ status: 'project', note: expect.stringMatching(/this computer/) });
    expect(ask(run, token, { ...POST, site: 'app.staging.example.com' })).toEqual({ status: 'project' });
    expect(ask(run, token, { ...POST, site: 'not a site' })).toMatchObject({ status: 'no', again: true });
    expect(ask(run, 'wrong-pass', POST)).toMatchObject({ status: 'no', note: expect.stringMatching(/not known/) });
    expect(ask('no-such-run', token, POST)).toMatchObject({ status: 'no' });
    expect(project.approvals ?? []).toEqual([]);
    closeRun(run);
  });

  it('finds the site in what an agent wrote, and asks again when there is none', async () => {
    expect(siteOf('feed.example.com')).toBe('feed.example.com');
    expect(siteOf('https://www.Example.com/feed/latest?x=1')).toBe('www.example.com');
    // Seen in a real run: the agent added the port and a description.
    expect(siteOf('127.0.0.2:8099 (Example Feed)')).toBe('127.0.0.2');
    expect(siteOf('the site example.com, please')).toBe('example.com');
    expect(siteOf('localhost')).toBe('localhost');
    // A name in words is not a site: a part of a longer phrase counts only with a dot in it.
    for (const none of ['Example Feed', 'the feed', '', 'not a site']) expect(siteOf(none), none).toBeUndefined();

    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    expect(ask(run, token, { ...POST, site: 'Example Feed' })).toMatchObject({ status: 'no', again: true, note: expect.stringMatching(/as it stands in the address bar/) });
    expect(project.approvals ?? []).toEqual([]);
    // The owner is shown, and opens, the site as the harness understood it.
    expect(ask(run, token, { ...POST, site: 'feed.example.com:8443 (the feed)' })).toMatchObject({ status: 'pending', site: 'feed.example.com' });
    expect(reload(project.id).approvals!.map((a) => a.site)).toEqual(['feed.example.com']);
    closeRun(run);
  });

  it('keeps a "no", and does not let an agent ask without end', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const first = ask(run, token, POST);
    decide(project.id, first.id!, 'no');
    expect(await wait(run, token, first.id!, 1000)).toMatchObject({ status: 'no' });
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
    // Each further question is a new card, up to a limit; after that the harness answers for the owner.
    const more = Array.from({ length: 9 }, (_, i) => ask(run, token, { ...POST, site: `site${i}.example.com` }));
    expect(more.slice(0, 7).every((a) => a.status === 'pending')).toBe(true);
    expect(more[7]).toMatchObject({ status: 'no', note: expect.stringMatching(/asked many times/) });
    expect(reload(project.id).approvals).toHaveLength(8);
    // The agent finished while seven of them were still open: nobody waits behind those any more.
    closeRun(run);
    const left = reload(project.id).approvals!;
    expect(left.filter((a) => a.status === 'missed')).toHaveLength(7);
    expect(left.filter((a) => a.status === 'missed').every((a) => /finished before an answer/.test(a.note ?? ''))).toBe(true);
    expect(() => decide(project.id, left.at(-1)!.id, 'once')).toThrow(/already carried on without this step/);
  });

  it('unlocks a site for the whole project when the owner chooses that', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const first = ask(run, token, POST);
    decide(project.id, first.id!, 'project');
    expect(reload(project.id).changeHosts).toEqual(['feed.example.com']);
    expect(mayChange(run, token, { host: 'www.feed.example.com', method: 'POST', path: '/comment' })).toBe(true);
    // Nothing more to ask for on that site, by this agent or the next.
    expect(ask(run, token, POST)).toEqual({ status: 'project' });
    closeRun(run);
    const next = runId();
    const nextToken = openRun(next, reload(project.id), 'persona_tester', 'persona_test');
    expect(ask(next, nextToken, POST)).toEqual({ status: 'project' });
    expect(mayChange(next, nextToken, { host: 'feed.example.com', method: 'POST', path: '/x' })).toBe(true);
    closeRun(next);
  });

  describe('when nobody answers', () => {
    const before = process.env.CODEHARNESS_APPROVAL_WAIT_MS;
    beforeAll(() => { process.env.CODEHARNESS_APPROVAL_WAIT_MS = '1000'; });
    afterAll(() => { if (before === undefined) delete process.env.CODEHARNESS_APPROVAL_WAIT_MS; else process.env.CODEHARNESS_APPROVAL_WAIT_MS = before; });

    it('the agent carries on without the step, and the owner sees that it was left out', async () => {
      const project = await quietProject();
      const run = runId();
      const token = openRun(run, project, 'tester', 'live_check');
      const started = Date.now();
      const answer = await askAndWait(run, token, POST);
      expect(answer.status).toBe('missed');
      expect(Date.now() - started).toBeGreaterThanOrEqual(900);
      expect(reload(project.id).approvals![0]).toMatchObject({ status: 'missed' });
      expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
      expect(giveUp(run, token, answer.id!)).toMatchObject({ status: 'missed' });
      closeRun(run);
    });

    it('the harness ends the question on time by itself, also when the agent never comes back for the answer', async () => {
      const project = await quietProject();
      const run = runId();
      const token = openRun(run, project, 'tester', 'live_check');
      const first = ask(run, token, POST);
      expect(first).toMatchObject({ status: 'pending', waitsUntil: expect.any(String) });
      const started = Date.now();
      // Somebody who waits is told as soon as the time is up.
      expect(await wait(run, token, first.id!, 20_000)).toMatchObject({ status: 'missed' });
      expect(Date.now() - started).toBeLessThan(6000);
      expect(reload(project.id).approvals![0]).toMatchObject({ status: 'missed' });
      // The card is gone, and an answer that comes late opens nothing.
      expect(() => decide(project.id, first.id!, 'once')).toThrow(/already carried on without this step/);
      expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
      closeRun(run);
    });
  });

  it('does not show a question as open after a restart, when no agent stands behind it any more', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    ask(run, token, POST);
    // Still open while its agent runs.
    expect(sweep(project)).toBe(false);
    // The harness stops and starts again: what it held in memory is gone, the saved project still says "pending".
    const saved = reload(project.id);
    expect(saved.approvals![0]!.status).toBe('pending');
    saved.approvals![0]!.runId = 'a-run-from-before-the-restart';
    saved.real = { at: new Date().toISOString(), listed: true, places: [], keys: [], running: 'look' };
    await recoverInterrupted([saved]);
    const after = reload(project.id);
    expect(after.approvals![0]).toMatchObject({ status: 'missed', note: expect.stringMatching(/restarted/) });
    expect(after.real!.running).toBeUndefined();
    expect(after.real!.failed).toMatch(/restarted/);
    closeRun(run);
  });

  it('is the first thing the owner is told about on their phone, in the agent\'s own words and never with a button', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const first = ask(run, token, POST);
    const told = describeForPhone(reload(project.id), true)!;
    expect(told).toMatchObject({ key: `permission:${first.id}`, mode: 'view' });
    expect(told.text).toMatch(/The QA engineer asks for your permission/);
    expect(told.text).toContain('feed.example.com');
    expect(told.text).toContain(POST.action);
    expect(told.text).toMatch(/Open the harness on your computer to allow it or to say no/);
    decide(project.id, first.id!, 'no');
    expect(describeForPhone(reload(project.id), true)?.key).not.toBe(`permission:${first.id}`);
    closeRun(run);
  });
});

/** A port nothing is listening on. */
const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

describe('the tools an agent is handed, talking to the running harness', () => {
  let app: FastifyInstance;
  let port = 0;
  let base = '';
  beforeAll(async () => {
    port = await freePort();
    app = await buildApp({ port, serveWeb: false });
    await app.listen({ port, host: '127.0.0.1' });
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => { await app.close(); });

  const send = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const untilAsked = async (id: string, count = 1): Promise<Project> => {
    for (let i = 0; i < 200; i++) {
      const p = reload(id);
      if ((p.approvals ?? []).filter((a) => a.status === 'pending').length >= count) return p;
      await sleep(25);
    }
    throw new Error('No question arrived.');
  };

  it('takes the owner\'s answer only from the harness\'s own page', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const first = ask(run, token, POST);
    const url = `/api/projects/${project.id}/approvals/${first.id}`;
    // A program on the command line, which names no page it comes from.
    const bare = await send(url, { decision: 'once' });
    expect(bare.status).toBe(403);
    expect(((await bare.json()) as { error: string }).error).toMatch(/only be given on the harness's own page/);
    // Another site's page.
    expect((await send(url, { decision: 'once' }, { origin: 'https://feed.example.com' })).status).toBe(403);
    expect(reload(project.id).approvals![0]!.status).toBe('pending');
    // The pass of the agent's own run is no way in either: it is for asking, not for answering.
    expect((await send(url, { decision: 'once' }, { 'x-codeharness-run': token })).status).toBe(403);
    expect((await send(url, { decision: 'maybe' }, { origin: base })).status).toBe(400);
    const ok = await send(url, { decision: 'once', note: '' }, { origin: base });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Project).approvals![0]!.status).toBe('once');
    closeRun(run);
  });

  it('answers the guard and the asking tool only when they show the pass of their own run', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const internal = async (action: string, body: unknown, pass?: string) => (await send(`/api/internal/runs/${run}/${action}`, body, pass ? { 'x-codeharness-run': pass } : {})).json() as Promise<Record<string, unknown>>;
    expect(await internal('ask', POST)).toMatchObject({ status: 'no' });
    expect(await internal('ask', POST, 'not-the-pass')).toMatchObject({ status: 'no' });
    expect(await internal('may-change', { host: 'feed.example.com', method: 'POST', path: '/x' }, 'not-the-pass')).toEqual({ allow: false });
    expect(reload(project.id).approvals ?? []).toEqual([]);
    const first = await internal('ask', POST, token);
    expect(first).toMatchObject({ status: 'pending' });
    expect(await internal('wait', { id: first.id, ms: 50 }, token)).toMatchObject({ status: 'pending' });
    expect(await internal('may-change', { host: 'feed.example.com', method: 'POST', path: '/x' }, token)).toEqual({ allow: false });
    expect(await internal('give-up', { id: first.id }, token)).toMatchObject({ status: 'missed' });
    closeRun(run);
  });

  /** Start the "ask the owner" tool the way a coding tool does, and talk to it as one does. */
  function askingTool(env: Record<string, string>) {
    const child = spawn(process.execPath, [path.resolve('tooling/ask-owner.mjs')], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
    const waiting = new Map<number, (message: { result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[]; serverInfo?: { name: string } } }) => void>();
    readline.createInterface({ input: child.stdout }).on('line', (line) => { const m = JSON.parse(line) as { id: number }; waiting.get(m.id)?.(m as never); });
    let id = 0;
    const call = (method: string, params: unknown = {}) => new Promise<Parameters<NonNullable<ReturnType<typeof waiting.get>>>[0]>((resolve) => { waiting.set(++id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
    const use = async (name: string, args: unknown) => { const r = (await call('tools/call', { name, arguments: args })).result!; return { text: r.content![0]!.text, isError: r.isError }; };
    /** What a coding tool sends when it calls off a call that is still running. */
    const callOff = (request: number) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: request, reason: 'stopped' } })}\n`);
    return { call, use, callOff, last: () => id, close: () => new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.stdin.end(); }) };
  }

  it('is handed to a coding tool so that one call stays short, however long the owner is given', () => {
    const server = ownerServer({ url: base, self: [], run: 'r1', token: 't', visits: '/nowhere' }, 600_000);
    // Claude Code moves a call that runs for two minutes to the background, and the agent then loses the answer.
    expect(OWNER_CALL_MS).toBeLessThan(100_000);
    expect(server.env).toMatchObject({ CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: String(OWNER_CALL_MS), CODEHARNESS_RUN: 'r1' });
    expect(server.timeoutMs).toBeGreaterThan(OWNER_CALL_MS);
    expect(server.timeoutMs).toBeLessThan(120_000);
  });

  it('gives the agent the owner\'s answer in words that say exactly what it may do', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const tool = askingTool({ CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: token, CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: '1200' });
    expect((await tool.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result!.serverInfo!.name).toBe('codeharness-owner');
    expect((await tool.call('tools/list')).result!.tools!.map((t) => t.name)).toEqual(['ask_permission', 'keep_waiting']);

    // This computer needs no permission, and no card is shown for it.
    expect((await tool.use('ask_permission', { ...POST, site: 'localhost' })).text).toMatch(/^ALLOWED\. That is this computer/);
    expect((await tool.use('ask_permission', { ...POST, site: '' })).text).toMatch(/^NOT ASKED\..*Ask again\.$/);
    expect(reload(project.id).approvals ?? []).toEqual([]);

    // One call may not take for ever: after a while the agent is told to go on waiting, and not to do the step meanwhile.
    const waited = await tool.use('ask_permission', POST);
    const asked = (await untilAsked(project.id)).approvals![0]!;
    const still = new RegExp(`^STILL WAITING for the product owner, who has until .+ to answer\\. Call keep_waiting with the id "${asked.id}" now, and again each time you get this message, until the answer is ALLOWED, DECLINED or NO ANSWER\\. Do not do the step meanwhile, and do not stop waiting yourself\\.$`);
    expect(waited.text).toMatch(still);
    // The wait is a chain of short calls: as many as the owner needs.
    expect((await tool.use('keep_waiting', { id: asked.id })).text).toMatch(still);
    expect(reload(project.id).approvals![0]!.status).toBe('pending');
    const going = tool.use('keep_waiting', { id: asked.id });
    await sleep(100);
    expect((await send(`/api/projects/${project.id}/approvals/${asked.id}`, { decision: 'once', note: 'One comment only.' }, { origin: base })).status).toBe(200);
    expect((await going).text).toMatch(/^ALLOWED by the product owner, on feed\.example\.com only, until .* \(about 5 minutes from now\)\. Do what you asked for and nothing more, then carry on with your task\. The owner adds: One comment only\.$/);

    // A second site, named with words around it, and this time the owner says no.
    const second = tool.use('ask_permission', { ...POST, site: 'https://shop.example.org/cart (the shop)' });
    const open = (await untilAsked(project.id)).approvals!.find((a) => a.status === 'pending')!;
    expect(open.site).toBe('shop.example.org');
    await send(`/api/projects/${project.id}/approvals/${open.id}`, { decision: 'no', note: '' }, { origin: base });
    expect((await second).text).toMatch(/^DECLINED\. The product owner said no\. Do not do it, and do not look for another way to do it\./);
    expect((await tool.use('no_such_action', {})).isError).toBe(true);
    await tool.close();
    closeRun(run);
  });

  it('tells the agent the step is declined when the harness cannot be asked, or does not know it', async () => {
    const project = await quietProject();
    const run = runId();
    openRun(run, project, 'tester', 'live_check');
    const stranger = askingTool({ CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: 'not-the-pass', CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: '1200' });
    expect((await stranger.use('ask_permission', POST)).text).toMatch(/^DECLINED\. This agent is not known to the harness\./);
    await stranger.close();
    const deaf = askingTool({ CODEHARNESS_URL: `http://127.0.0.1:${await freePort()}`, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: 'x', CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: '1200' });
    const answer = await deaf.use('ask_permission', POST);
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/could not be asked.*Treat this as DECLINED/);
    await deaf.close();
    expect(reload(project.id).approvals ?? []).toEqual([]);
    closeRun(run);
  });

  it('closes the question when the agent stops waiting, so that no card is left that answers into nothing', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const tool = askingTool({ CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: token, CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: '30000' });
    const waiting = tool.use('ask_permission', POST);
    const asked = (await untilAsked(project.id)).approvals![0]!;
    // Seen in a real run: the agent stopped its own waiting call, and the owner's answer then reached nobody.
    tool.callOff(tool.last());
    expect((await waiting).text).toMatch(/^NO ANSWER\./);
    expect(reload(project.id).approvals![0]).toMatchObject({ status: 'missed', note: 'The agent stopped waiting before an answer came.' });
    const late = await send(`/api/projects/${project.id}/approvals/${asked.id}`, { decision: 'once', note: '' }, { origin: base });
    expect(late.status).toBe(409);
    expect(((await late.json()) as { error: string }).error).toMatch(/already carried on without this step/);
    expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
    // Calling off a call that is not waiting for anybody changes nothing.
    tool.callOff(9999);
    expect((await tool.use('ask_permission', { ...POST, site: 'localhost' })).text).toMatch(/^ALLOWED/);
    await tool.close();
    closeRun(run);
  });

  it('tells the agent when it comes back too late for a permission that was given for a few minutes', async () => {
    const before = process.env.CODEHARNESS_APPROVAL_ONCE_MS;
    process.env.CODEHARNESS_APPROVAL_ONCE_MS = '1000';
    try {
      const project = await quietProject();
      const run = runId();
      const token = openRun(run, project, 'tester', 'live_check');
      const tool = askingTool({ CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: token, CODEHARNESS_WAIT_MS: '600000', CODEHARNESS_CALL_MS: '1000' });
      expect((await tool.use('ask_permission', POST)).text).toMatch(/^STILL WAITING/);
      const asked = reload(project.id).approvals![0]!;
      expect((await send(`/api/projects/${project.id}/approvals/${asked.id}`, { decision: 'once', note: '' }, { origin: base })).status).toBe(200);
      await sleep(1300); // the agent was busy with something else meanwhile
      expect((await tool.use('keep_waiting', { id: asked.id })).text).toMatch(/^TOO LATE\. The product owner allowed this until .+, and that time has passed\. Do not do it now\. If your task still needs it, ask again with ask_permission\.$/);
      expect(mayChange(run, token, { host: 'feed.example.com', method: 'POST', path: '/comment' })).toBe(false);
      // Asking again puts a new card in front of the owner.
      const again = tool.use('ask_permission', POST);
      const open = (await untilAsked(project.id)).approvals!.find((a) => a.status === 'pending')!;
      expect(open.id).not.toBe(asked.id);
      await send(`/api/projects/${project.id}/approvals/${open.id}`, { decision: 'no', note: '' }, { origin: base });
      expect((await again).text).toMatch(/^DECLINED/);
      await tool.close();
      closeRun(run);
    } finally {
      if (before === undefined) delete process.env.CODEHARNESS_APPROVAL_ONCE_MS; else process.env.CODEHARNESS_APPROVAL_ONCE_MS = before;
    }
  });

  it('gives up for the agent when the owner does not answer within the time they are given', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const tool = askingTool({ CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: token, CODEHARNESS_WAIT_MS: '1000', CODEHARNESS_CALL_MS: '5000' });
    expect((await tool.use('ask_permission', POST)).text).toMatch(/^NO ANSWER\. The product owner did not answer in time\. Do not do it\./);
    expect(reload(project.id).approvals![0]!.status).toBe('missed');
    await tool.close();
    closeRun(run);
  });

  it('lets the browser guard enforce the answer, and write down where the browser really went', async () => {
    const project = await quietProject();
    const run = runId();
    const token = openRun(run, project, 'tester', 'live_check');
    const visits = visitsFile(project.id, run);
    fs.mkdirSync(path.dirname(visits), { recursive: true });
    const env = { CODEHARNESS_CHANGE_HOSTS: 'localhost,127.0.0.1', CODEHARNESS_SELF: `127.0.0.1:${port},localhost:${port}`, CODEHARNESS_URL: base, CODEHARNESS_RUN: run, CODEHARNESS_TOKEN: token, CODEHARNESS_VISITS: visits };
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      type Handler = (route: never) => unknown;
      let routed = 0;
      let handler: Handler = () => undefined;
      let responded: (response: never) => unknown = () => undefined;
      const context = { route: async (_pattern: string, h: Handler) => { routed++; handler = h; }, on: (_event: string, h: (response: never) => unknown) => { responded = h; } };
      await guard({ page: { context: () => context } } as never);
      await guard({ page: { context: () => context } } as never); // a second page of the same browser: the guard is already there
      expect(routed).toBe(1);
      const verdict = async (method: string, url: string): Promise<'through' | 'blocked'> => {
        let result: 'through' | 'blocked' = 'through';
        await handler({ request: () => ({ method: () => method, url: () => url, resourceType: () => 'fetch' }), fallback: () => { result = 'through'; }, abort: () => { result = 'blocked'; } } as never);
        return result;
      };
      const opened = (url: string, status: number, opts: { navigation?: boolean; inFrame?: boolean } = {}) => responded({ url: () => url, status: () => status, request: () => ({ isNavigationRequest: () => opts.navigation !== false, frame: () => ({ parentFrame: () => (opts.inFrame ? {} : null) }) }) } as never);

      // Reading is free. The harness's own pages are closed to this browser, even for reading: that is where the owner answers.
      expect(await verdict('GET', 'https://www.feed.example.com/latest')).toBe('through');
      expect(await verdict('GET', `${base}/`)).toBe('blocked');
      expect(await verdict('POST', `http://localhost:${port}/api/projects/${project.id}/approvals/a1`)).toBe('blocked');
      expect(await verdict('POST', 'http://localhost:3000/save')).toBe('through');
      // A change on a real site: stopped, and written down.
      expect(await verdict('POST', 'https://www.feed.example.com/comment')).toBe('blocked');

      const first = ask(run, token, POST);
      expect(await verdict('POST', 'https://www.feed.example.com/comment')).toBe('blocked');
      decide(project.id, first.id!, 'once');
      await sleep(350); // a "no" is remembered for a third of a second
      expect(await verdict('POST', 'https://www.feed.example.com/comment')).toBe('through');
      expect(await verdict('POST', 'https://other.example.org/track')).toBe('blocked');

      // Whole pages that opened are counted; what loads inside them is not.
      opened('https://www.feed.example.com/latest', 200);
      opened('https://www.feed.example.com/login?next=/latest', 200);
      opened('https://www.feed.example.com/missing', 404);
      opened('https://www.feed.example.com/picture.png', 200, { navigation: false });
      opened('https://ads.example.net/frame', 200, { inFrame: true });

      expect(visitsOf(project.id, run)).toEqual([
        { host: 'www.feed.example.com', pages: 2, walls: 1, blocked: 2, changes: 1 },
        { host: 'other.example.org', pages: 0, walls: 0, blocked: 1, changes: 0 },
      ]);
      expect(reload(project.id).approvals![0]!.sent!.map((s) => `${s.method} ${s.path}`)).toEqual(['POST www.feed.example.com/comment']);
      // The record names sites and paths. It holds nothing of what was on the pages.
      expect(fs.readFileSync(visits, 'utf8')).not.toMatch(/next=|token|cookie/i);
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      closeRun(run);
    }
  });
});
