import { loadGlobalLessons, removeGlobalLesson } from '../core/lessons.ts';
import { actOnAdvice, askAdvisor, explainBlockNow } from '../engine/advisor.ts';
import crypto from 'node:crypto';
import { readLimits } from '../agents/claudeUsage.ts';
import { readCodexLimits, useCodexReset } from '../agents/codexLimits.ts';
import { agentEnv } from '../agents/env.ts';
import { checkPullRequest, dismissProposal, fixPullRequest, publishProject } from '../engine/publish.ts';
import { connectTelegram, disconnectTelegram, notifyStatus, sendTest, setAllowApprove } from '../notify/notifier.ts';
import { PROVIDER_IDS } from '../../shared/providers.ts';
import { providerStatuses, removeProvider, setProvider, testProvider } from '../agents/providers.ts';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { REQUEST_KINDS, AGENTS, AUTONOMY_LEVELS, DRAFT_TIMINGS, IDEA_DECISIONS, PR_REACTIONS, ROLES, VOICES, type Meta, type Settings } from '../../shared/types.ts';
import os from 'node:os';
import { clearLimit, isLimited, listAccounts, looksLikeLimit, markLimited, recordLimits, recordRun } from '../agents/accounts.ts';
import { updateTool } from '../agents/catalog.ts';
import { explainFailure } from '../agents/explain.ts';
import { detectAgents, getAdapter, getSettings } from '../agents/registry.ts';
import { subscribe } from '../core/events.ts';
import { screensDir, HOME, isValidId, listProjects, loadProject, readRunLog, saveSettings, WORKSPACES_DIR } from '../core/store.ts';
import { agentsRunning, diaryOf, persist, shotsOf } from '../engine/runner.ts';
import { currentJob, listCases, listResults, startEval, summarise } from '../engine/evals.ts';
import { answerSide, suggestSide, addRequest, editRequest, createProject, mustLoad, decideGate, editLesson, explainGate, kick, redrawVisuals, listDocs, retry, setAutonomy, submitAnswers, changeReal, runReal, storeKey } from '../engine/orchestrator.ts';
import { ask, decide, giveUp, mayChange, wait } from '../engine/approvals.ts';
import { keyLeaks, keyStatuses } from '../core/vault.ts';
import { setSelfPort } from '../core/self.ts';
import { checkingNow } from '../engine/checks.ts';
import { DEFAULT_TOOLS, cleanHost } from '../../shared/tools.ts';
import { BROWSER_PROFILE, checkBrowserTool, chromePath } from '../tools/browser.ts';
import { shotsDir } from '../core/store.ts';
import { spawn } from 'node:child_process';
import { listGuidelines, readGuideline, resetGuideline, saveGuideline } from '../engine/playbook.ts';

const NewProject = z.object({
  name: z.string().trim().min(1).max(80),
  idea: z.string().trim().min(1).max(20_000),
  autonomy: z.enum(AUTONOMY_LEVELS),
  skipMarket: z.boolean().default(false),
  demo: z.boolean().default(false),
});

const ModelName = z.string().max(120).regex(/^[\w./:@-]*$/, 'Model names may only contain letters, digits and . / : @ - _');
const Assignment = z.object({
  agent: z.enum(AGENTS),
  model: ModelName,
  profile: z.string().max(40).regex(/^[a-z0-9-]*$/).optional(),
});

// Variables that change what program runs or what code it loads are refused,
// so a profile can only redirect a tool's own configuration.
const ENV_DENY = /^(PATH|HOME|SHELL|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONSTARTUP|BASH_ENV|ENV|IFS|LD_.*|DYLD_.*)$/;
const ProfileBody = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Profile ids use lowercase letters, digits and dashes'),
  label: z.string().trim().min(1).max(60),
  agent: z.enum(AGENTS),
  env: z.record(z.string().regex(/^[A-Z_][A-Z0-9_]{0,60}$/, 'Variable names use capital letters, digits and underscores').refine((k) => !ENV_DENY.test(k), 'That variable may not be set in a profile'), z.string().max(500)),
});

const SettingsBody = z.object({
  roles: z.record(z.enum(ROLES), Assignment),
  profiles: z.array(ProfileBody).max(30).default([]),
  fallbacks: z.record(z.enum(ROLES), z.array(Assignment).max(5)),
  limitCooldownMinutes: z.number().int().min(1).max(10_080).default(60),
  switchThreshold: z.number().min(0.5).max(1).default(0.95),
  preferSoonestReset: z.boolean().default(true),
  waitForReset: z.boolean().default(false),
  maxWaitHours: z.number().min(0.01).max(168).default(12),
  maxQuestionRounds: z.number().int().min(1).max(20).default(6),
  parallelAgents: z.number().int().min(1).max(8).default(3),
  shieldCredentials: z.boolean().default(true),
  codexSandboxNetwork: z.boolean().default(false),
  prReaction: z.enum(PR_REACTIONS).default('observe'),
  draftTiming: z.enum(DRAFT_TIMINGS).default('early'),
  modelCascade: z.boolean().default(true),
  mutationTesting: z.boolean().default(true),
  twoPartReview: z.boolean().default(true),
  marketResearch: z.boolean().default(true),
  sideTasks: z.boolean().default(true),
  realChecks: z.boolean().default(true),
  webResearch: z.boolean().default(true),
  confirmVision: z.boolean().default(true),
  blockedReports: z.boolean().default(true),
  selfRepair: z.boolean().default(true),
  tools: z.object({ browser: z.object({ enabled: z.boolean(), roles: z.array(z.enum(ROLES)).max(20), profile: z.enum(['clean', 'signed_in']), show: z.boolean() }) }).default(DEFAULT_TOOLS),
  research: z.boolean().default(true),
  designTwice: z.boolean().default(true),
  secondOpinions: z.boolean().default(true),
  passThroughEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,60}$/)).max(40).default([]),
  agentVoice: z.enum(VOICES).default('ultracave'),
  // Only the installed tools have tiers, so this must not demand an entry for every tool.
  tiers: z.partialRecord(z.enum(AGENTS), z.object({ strong: ModelName, balanced: ModelName, fast: ModelName })).optional(),
  agents: z.record(
    z.enum(['claude', 'codex', 'gemini', 'opencode']),
    z.object({ command: z.string().trim().min(1).max(300), extraArgs: z.array(z.string().max(300)).max(20) }),
  ),
  maxFixAttempts: z.number().int().min(1).max(10),
  runTimeoutMinutes: z.number().int().min(1).max(240),
});

const ARTIFACT_RE = /^(docs\/[\w./-]+\.md|README\.md|\.harness\/checks\.json)$/;

export async function buildApp(opts: { port: number; serveWeb?: boolean }): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  setSelfPort(opts.port); // the tools the harness hands its agents call it back here
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, '127.0.0.1:5173', 'localhost:5173']);
  const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));

  // The server only listens on this computer, but a web page you visit could
  // still try to talk to it. These two checks stop that:
  //  - Host must be a local name (blocks DNS-rebinding).
  //  - A request that changes something must come from our own page (blocks CSRF).
  app.addHook('onRequest', async (req, reply) => {
    if (!allowedHosts.has(req.headers.host ?? '')) return reply.code(403).send({ error: 'Forbidden host' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin !== undefined && !allowedOrigins.has(origin)) return reply.code(403).send({ error: 'Forbidden origin' });
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return reply.code(415).send({ error: 'JSON required' });
    }
  });

  app.setErrorHandler((err: Error, _req, reply) => {
    const status = err instanceof z.ZodError ? 400 : 409;
    reply.code(status).send({ error: err instanceof z.ZodError ? err.issues.map((i) => i.message).join('; ') : err.message });
  });

  app.get<{ Querystring: { refresh?: string } }>('/api/meta', async (req): Promise<Meta> => {
    const settings = getSettings();
    const agents = await detectAgents(settings, req.query.refresh === '1');
    return { agents, accounts: listAccounts(settings, agents.filter((a) => a.available).map((a) => a.id)), settings, home: HOME, workspacesDir: WORKSPACES_DIR };
  });

  // ---------- tools agents can be handed ----------
  app.post('/api/tools/browser/check', async () => checkBrowserTool(getSettings().tools?.browser ?? DEFAULT_TOOLS.browser));
  app.post('/api/tools/browser/open', async () => {
    const chrome = chromePath();
    if (!chrome) throw new Error('Google Chrome was not found on this computer. Install it, then try again: the signed-in testing browser uses Chrome.');
    fs.mkdirSync(BROWSER_PROFILE, { recursive: true });
    // Its own profile folder, so it shares nothing with the owner's everyday browser. Left running for the owner to sign in and close.
    spawn(chrome, [`--user-data-dir=${BROWSER_PROFILE}`, '--no-first-run', '--no-default-browser-check'], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/change-hosts', async (req) => {
    const body = z.object({ hosts: z.array(z.string().max(300)).max(20) }).parse(req.body);
    const project = mustLoad(req.params.id);
    const bad = body.hosts.filter((h) => h.trim() && !cleanHost(h));
    if (bad.length) throw new Error(`These are not site names: ${bad.join(', ')}. Write a name such as example.com.`);
    project.changeHosts = [...new Set(body.hosts.map((h) => cleanHost(h)).filter((h): h is string => !!h))];
    persist(project);
    return project;
  });
  app.get<{ Params: { id: string; runId: string; file: string } }>('/api/projects/:id/runs/:runId/shots/:file', async (req, reply) => {
    const { id, runId, file } = req.params;
    if (!isValidId(id) || !isValidId(runId) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g)$/.test(file)) return reply.code(404).send({ error: 'Not found' });
    const abs = path.join(shotsDir(id, runId), file);
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: 'Not found' });
    return reply.type(file.endsWith('.png') ? 'image/png' : 'image/jpeg').header('Cache-Control', 'no-cache').send(fs.readFileSync(abs));
  });

  // ---------- an agent asks the owner, in the moment ----------
  // Called by the tools the harness itself starts for an agent: the guard on its browser, and its "ask the owner" tool.
  // Each shows the pass of the run it belongs to; without it nothing is answered and nothing is allowed.
  const pass = (req: { headers: Record<string, unknown> }) => String(req.headers['x-codeharness-run'] ?? '');
  const RunId = z.string().regex(/^[a-z0-9-]{1,80}$/);
  app.post<{ Params: { run: string } }>('/api/internal/runs/:run/ask', async (req) => {
    const body = z.object({ site: z.string().max(300).default(''), action: z.string().max(2000).default(''), why: z.string().max(2000).default('') }).parse(req.body);
    return ask(RunId.parse(req.params.run), pass(req), body);
  });
  app.post<{ Params: { run: string } }>('/api/internal/runs/:run/wait', async (req) => {
    const body = z.object({ id: z.string().max(40), ms: z.number().min(0).max(45_000).default(30_000) }).parse(req.body);
    return wait(RunId.parse(req.params.run), pass(req), body.id, body.ms);
  });
  app.post<{ Params: { run: string } }>('/api/internal/runs/:run/give-up', async (req) => {
    const body = z.object({ id: z.string().max(40), stopped: z.boolean().default(false) }).parse(req.body);
    return giveUp(RunId.parse(req.params.run), pass(req), body.id, body.stopped);
  });
  app.post<{ Params: { run: string } }>('/api/internal/runs/:run/may-change', async (req) => {
    const body = z.object({ host: z.string().max(300), method: z.string().max(20).default(''), path: z.string().max(400).default('') }).parse(req.body);
    return { allow: mayChange(RunId.parse(req.params.run), pass(req), body) };
  });
  // The owner's answer. Only the harness's own page can send it: the agent's browser is kept away from this address.
  app.post<{ Params: { id: string; approval: string } }>('/api/projects/:id/approvals/:approval', async (req, reply) => {
    // A browser always says which page a request like this comes from. A program run from a command line does not, unless it sets out to pretend.
    if (!allowedOrigins.has(String(req.headers.origin ?? ''))) return reply.code(403).send({ error: 'This answer can only be given on the harness\'s own page.' });
    const body = z.object({ decision: z.enum(['once', 'project', 'no']), note: z.string().max(400).default('') }).parse(req.body);
    return decide(req.params.id, req.params.approval, body.decision, body.note);
  });

  // ---------- the real thing: the places a product depends on outside this computer, and the keys for them ----------
  const keysOf = (id: string) => {
    const project = mustLoad(id);
    return { keys: keyStatuses(project.id, (project.real?.keys ?? []).map((k) => k.name)), leaks: keyLeaks(project.id) };
  };
  // The browser can store a key and take one away. It is never given one back.
  app.get<{ Params: { id: string } }>('/api/projects/:id/keys', async (req) => keysOf(req.params.id));
  app.put<{ Params: { id: string; name: string } }>('/api/projects/:id/keys/:name', async (req) => {
    storeKey(req.params.id, req.params.name, z.object({ value: z.string().max(4100) }).parse(req.body).value);
    return keysOf(req.params.id);
  });
  app.post<{ Params: { id: string; name: string } }>('/api/projects/:id/keys/:name/remove', async (req) => {
    storeKey(req.params.id, req.params.name, undefined);
    return keysOf(req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/real', async (req) => {
    const edit = z.discriminatedUnion('action', [
      z.object({ action: z.literal('check'), place: z.string().max(12), check: z.boolean() }),
      z.object({ action: z.literal('remove'), place: z.string().max(12) }),
      z.object({ action: z.literal('add'), kind: z.enum(['site', 'service']), name: z.string().max(80), host: z.string().max(300).default(''), what: z.string().max(400).default(''), signIn: z.boolean().default(false), pages: z.array(z.string().max(500)).max(4).default([]) }),
    ]).parse(req.body);
    return changeReal(req.params.id, edit);
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/real/run', async (req) => runReal(req.params.id, z.object({ kind: z.enum(['list', 'look', 'live']) }).parse(req.body).kind));
  // One click from the place where it matters: hand the testers a browser. Everything else about it stays under Agents & settings.
  app.post('/api/tools/browser/on', async () => {
    const settings = getSettings();
    const browser = { ...(settings.tools?.browser ?? DEFAULT_TOOLS.browser), enabled: true };
    browser.roles = [...new Set([...browser.roles, ...DEFAULT_TOOLS.browser.roles])];
    saveSettings({ ...settings, tools: { ...settings.tools, browser } });
    return getSettings();
  });

  app.get('/api/guidelines', async () => listGuidelines());
  app.get<{ Params: { kind: string; name: string } }>('/api/guidelines/:kind/:name', async (req) => readGuideline(req.params.kind, req.params.name));
  app.put<{ Params: { kind: string; name: string } }>('/api/guidelines/:kind/:name', async (req) => saveGuideline(req.params.kind, req.params.name, z.object({ text: z.string().max(60_000) }).parse(req.body).text));
  app.post<{ Params: { kind: string; name: string } }>('/api/guidelines/:kind/:name/reset', async (req) => resetGuideline(req.params.kind, req.params.name));
  app.put('/api/settings', async (req) => {
    const settings = SettingsBody.parse(req.body) as Settings;
    saveSettings(settings);
    return settings;
  });

  app.post<{ Params: { key: string } }>('/api/accounts/:key/clear-limit', async (req) => {
    clearLimit(req.params.key);
    return { ok: true };
  });

  // Spend one of a Codex account's limit resets. It cannot be undone, so it happens only on the owner's click.
  const resetting = new Set<string>();
  const unanswered = new Map<string, string>();
  app.post<{ Params: { key: string } }>('/api/accounts/:key/use-reset', async (req) => {
    const settings = getSettings();
    const [agent, profileId = 'default'] = req.params.key.split(':');
    if (agent !== 'codex') throw new Error('Only Codex lets a tool use a limit reset. For other services, use the reset in their own app.');
    const profile = settings.profiles.find((p) => p.id === profileId && p.agent === 'codex');
    if (profileId !== 'default' && !profile) throw new Error('Unknown account.');
    if (resetting.has(req.params.key)) throw new Error('A reset is already being used for this account.');
    // Each click gets its own key. If Codex's answer is lost, the next click sends the same key again, and Codex counts the two as one.
    const idempotencyKey = unanswered.get(req.params.key) ?? `codeharness-${crypto.randomUUID()}`;
    unanswered.set(req.params.key, idempotencyKey);
    resetting.add(req.params.key);
    try {
      const assignment = { agent: 'codex' as const, model: '', profile: profileId === 'default' ? '' : profileId };
      const env = { ...agentEnv('codex', process.env, settings.shieldCredentials, settings.passThroughEnv).env, ...profile?.env };
      const command = settings.agents.codex.command || 'codex';
      const used = await useCodexReset(command, env, idempotencyKey);
      if (used.error) throw new Error(used.error);
      unanswered.delete(req.params.key);
      // What matters is what the account says afterwards, not what the reset reported.
      const after = await readCodexLimits(command, env);
      if (after.limits) recordLimits(assignment, after.limits);
      if (used.outcome === 'reset' && !after.limits?.limited) clearLimit(req.params.key);
      const message = { reset: 'A reset was used. The limits were read again.', nothingToReset: 'Codex says there is nothing to reset, so no reset was spent.', noCredit: 'This account has no reset available.', alreadyRedeemed: 'This reset had already been used a moment ago. The limits were read again.' }[used.outcome!];
      return { outcome: used.outcome, message, stillLimited: !!after.limits?.limited };
    } finally {
      resetting.delete(req.params.key);
    }
  });

  // Ask an account for its current limits by sending the smallest possible
  // request. This consumes a little of that account's allowance, so it only
  // happens when the owner presses the button.
  const probing = new Set<string>();
  app.post<{ Params: { key: string } }>('/api/accounts/:key/check', async (req) => {
    const settings = getSettings();
    const [agent, profileId = 'default'] = req.params.key.split(':');
    const parsed = z.enum(AGENTS).safeParse(agent);
    if (!parsed.success || parsed.data === 'mock') throw new Error('Unknown account.');
    const assignment = { agent: parsed.data, model: '', profile: profileId === 'default' ? '' : profileId };
    const profile = settings.profiles.find((p) => p.id === profileId && p.agent === parsed.data);
    if (profileId !== 'default' && !profile) throw new Error('Unknown account.');
    // After using a limit reset on the provider's site, the owner asks for a fresh check of a resting account.
    const afterReset = z.object({ afterReset: z.boolean().default(false) }).parse(req.body ?? {}).afterReset;
    if (isLimited(assignment) && !afterReset) throw new Error('This account is resting after a limit.');
    if (probing.has(req.params.key)) throw new Error('A check is already running for this account.');
    probing.add(req.params.key);
    // Claude Code and Codex can say how full the account is without spending any of it. Ask that first.
    try {
      const env = { ...agentEnv(parsed.data, process.env, settings.shieldCredentials, settings.passThroughEnv).env, ...profile?.env };
      const free = await readLimits(parsed.data, settings.agents[parsed.data].command || parsed.data, env)?.catch(() => undefined);
      if (free?.limits) {
        recordLimits(assignment, free.limits);
        if (free.limits.limited) {
          const until = free.limits.resetsAt && free.limits.resetsAt > new Date() ? free.limits.resetsAt : new Date(Date.now() + settings.limitCooldownMinutes * 60_000);
          markLimited(assignment, until);
          probing.delete(req.params.key);
          return { ok: false, reported: true, model: '', output: 'This account is still at its usage limit.' };
        }
        clearLimit(req.params.key);
        probing.delete(req.params.key);
        return { ok: true, reported: true, model: '', free: true, output: '' };
      }
    } catch {
      // fall through to the check that sends a tiny request
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeharness-check-'));
    try {
      fs.writeFileSync(path.join(dir, 'prompt.md'), 'Reply with the single word ok. Do not use any tools and do not create or change any files.\n');
      const started = Date.now();
      let output = '';
      // Test with the model a role would really use on this account, so the check finds the same problems a project would.
      const uses = [...Object.values(settings.roles), ...Object.values(settings.fallbacks).flat()].filter((r) => r.agent === parsed.data && (r.profile || 'default') === profileId);
      const model = uses.find((r) => r.model)?.model ?? '';
      const result = await getAdapter(parsed.data, settings).run({ cwd: dir, promptFile: 'prompt.md', task: 'questions', model, timeoutMs: 120_000, env: profile?.env ?? {}, onOutput: (c) => { output = (output + c).slice(-1500); }, ctx: { projectName: 'check', idea: '' } });
      recordRun(assignment, (Date.now() - started) / 1000, result.usage, result.limit);
      const ok = result.exitCode === 0;
      // The check is the evidence: still limited keeps the account resting, a clean answer frees it.
      const stillLimited = result.limit?.limited || looksLikeLimit(result.exitCode, output);
      if (stillLimited) {
        const until = result.limit?.resetsAt && result.limit.resetsAt > new Date() ? result.limit.resetsAt : new Date(Date.now() + settings.limitCooldownMinutes * 60_000);
        markLimited(assignment, until);
        return { ok: false, reported: result.limit !== undefined, model, output: 'This account is still at its usage limit.' };
      }
      if (ok) clearLimit(req.params.key);
      return { ok, reported: result.limit !== undefined, model, output: ok ? '' : (explainFailure(parsed.data, output, model) ?? output.slice(-600)) };
    } finally {
      probing.delete(req.params.key);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // Update an agent tool with its own update command. Refused while agents are working: replacing a program that is running is asking for trouble.
  app.post<{ Params: { id: string } }>('/api/agents/:id/update', async (req) => {
    const id = z.enum(['claude', 'codex', 'gemini', 'opencode']).parse(req.params.id);
    if (agentsRunning() > 0) throw new Error('Agents are working right now. Update when no project is running.');
    const settings = getSettings();
    const result = await updateTool(id, settings.agents[id].command);
    const status = (await detectAgents(settings, true)).find((a) => a.id === id);
    return { ...result, version: status?.version, newerVersion: status?.newerVersion ?? null };
  });

  // The owner's own API keys. The browser can set, test and remove a key; it is never given one back.
  app.get('/api/providers', async () => providerStatuses());
  app.put<{ Params: { id: string } }>('/api/providers/:id', async (req) => {
    const id = z.enum(PROVIDER_IDS).parse(req.params.id);
    const body = z.object({ key: z.string().max(500).optional(), baseUrl: z.string().max(300).optional() }).parse(req.body);
    setProvider(id, body);
    void detectAgents(getSettings(), true);
    return providerStatuses();
  });
  app.post<{ Params: { id: string } }>('/api/providers/:id/remove', async (req) => {
    removeProvider(z.enum(PROVIDER_IDS).parse(req.params.id));
    void detectAgents(getSettings(), true);
    return providerStatuses();
  });
  app.post<{ Params: { id: string } }>('/api/providers/:id/test', async (req) => {
    const result = await testProvider(z.enum(PROVIDER_IDS).parse(req.params.id));
    void detectAgents(getSettings(), true);
    return { ...result, providers: providerStatuses() };
  });

  // Pictures of the real product, taken when a ticket passed.
  app.get<{ Params: { id: string; ticket: string; file: string } }>('/api/projects/:id/screens/:ticket/:file', async (req, reply) => {
    const { id, ticket, file } = req.params;
    if (!isValidId(id) || !/^[A-Za-z0-9-]{1,20}$/.test(ticket) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|jpe?g|webp)$/.test(file)) return reply.code(404).send({ error: 'Not found' });
    const abs = path.join(screensDir(id, ticket), file);
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: 'Not found' });
    return reply.type(file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg').header('Cache-Control', 'no-cache').send(fs.readFileSync(abs));
  });

  // The pictures: the architecture map and the sketches of the screens.
  app.post<{ Params: { id: string } }>('/api/projects/:id/requests', async (req) => {
    const body = z.object({ kind: z.enum(REQUEST_KINDS), text: z.string().max(6000) }).parse(req.body);
    return addRequest(req.params.id, body.kind, body.text);
  });
  app.post<{ Params: { id: string; request: string } }>('/api/projects/:id/requests/:request', async (req) => editRequest(req.params.id, req.params.request, z.object({ action: z.enum(['remove', 'up', 'down']) }).parse(req.body).action));
  app.post<{ Params: { id: string; item: string } }>('/api/projects/:id/side/:item', async (req) => answerSide(req.params.id, req.params.item, z.object({ answer: z.string().max(2000).optional(), pick: z.number().int().min(0).max(10).optional(), skip: z.boolean().optional() }).parse(req.body)));
  app.post<{ Params: { id: string; item: string } }>('/api/projects/:id/side/:item/suggest', async (req) => suggestSide(req.params.id, req.params.item));
  app.get<{ Params: { id: string } }>('/api/projects/:id/checking', async (req) => ({ checking: checkingNow(mustLoad(req.params.id).workspace) ?? null }));
  app.post<{ Params: { id: string } }>('/api/projects/:id/visuals', async (req) => redrawVisuals(req.params.id));

  // Lessons: what the team learned on a project, and the ones the owner carries into every project.
  app.post<{ Params: { id: string; lesson: string } }>('/api/projects/:id/lessons/:lesson', async (req) => editLesson(req.params.id, req.params.lesson, z.object({ action: z.enum(['remove', 'promote']) }).parse(req.body).action));
  app.get('/api/lessons', async () => loadGlobalLessons());
  app.post<{ Params: { lesson: string } }>('/api/lessons/:lesson/remove', async (req) => removeGlobalLesson(req.params.lesson));

  // The owner's advisor: ask it something, or carry out one of the options it laid out.
  app.post<{ Params: { id: string } }>('/api/projects/:id/advisor', async (req) => {
    const body = z.object({ message: z.string().max(6000), council: z.boolean().default(false) }).parse(req.body);
    return askAdvisor(req.params.id, body.message, body.council);
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/blocked/explain', async (req) => explainBlockNow(req.params.id));
  app.post<{ Params: { id: string } }>('/api/projects/:id/advisor/act', async (req) => {
    const body = z.object({ messageId: z.string().max(40), option: z.number().int().min(0).max(10) }).parse(req.body);
    return actOnAdvice(req.params.id, body.messageId, body.option);
  });

  // Publishing a finished project as a pull request, and looking after it.
  app.post<{ Params: { id: string } }>('/api/projects/:id/publish', async (req) => publishProject(req.params.id, z.object({ repo: z.string().max(200).default('') }).parse(req.body).repo));
  app.post<{ Params: { id: string } }>('/api/projects/:id/publish/check', async (req) => checkPullRequest(req.params.id));
  app.post<{ Params: { id: string } }>('/api/projects/:id/publish/fix', async (req) => fixPullRequest(req.params.id));
  app.post<{ Params: { id: string } }>('/api/projects/:id/publish/dismiss', async (req) => dismissProposal(req.params.id));

  // Telegram: where the harness tells the owner that a project needs them.
  app.get('/api/notify', async () => notifyStatus());
  app.post('/api/notify/telegram', async (req) => connectTelegram(z.object({ token: z.string().max(200) }).parse(req.body).token));
  app.post('/api/notify/telegram/remove', async () => disconnectTelegram());
  app.post('/api/notify/options', async (req) => setAllowApprove(z.object({ allowApprove: z.boolean() }).parse(req.body).allowApprove));
  app.post('/api/notify/test', async () => sendTest());

  app.get('/api/evals', async () => {
    const results = listResults();
    return { cases: listCases().map((c) => ({ ...c, summaries: summarise(c.id, results) })), job: currentJob() ?? null };
  });

  app.post<{ Params: { id: string } }>('/api/evals/:id/run', async (req) => {
    const body = z.object({ repeats: z.number().int().min(1).max(10).default(3) }).parse(req.body);
    return startEval(req.params.id, body.repeats);
  });

  app.get('/api/projects', async () => listProjects().map(({ runs: _runs, ...p }) => p));

  app.post('/api/projects', async (req) => createProject(NewProject.parse(req.body)));

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const project = loadProject(req.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return { project, docs: listDocs(project.workspace) };
  });

  app.patch<{ Params: { id: string } }>('/api/projects/:id', async (req) => {
    const body = z.object({ autonomy: z.enum(AUTONOMY_LEVELS) }).parse(req.body);
    return setAutonomy(req.params.id, body.autonomy);
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/gate/explain', async (req) => explainGate(req.params.id));

  app.post<{ Params: { id: string } }>('/api/projects/:id/answers', async (req) => {
    const body = z.object({ answers: z.record(z.string(), z.string().max(5000)), finish: z.boolean().default(false) }).parse(req.body);
    return submitAnswers(req.params.id, body.answers, body.finish);
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/gate', async (req) => {
    const body = z.object({ decision: z.enum(['approve', 'changes']), feedback: z.string().max(10_000).default(''), selected: z.array(z.string().max(20)).max(20).optional(), choices: z.record(z.string().max(20), z.enum(IDEA_DECISIONS)).optional(), more: z.object({ features: z.array(z.string().max(200)).max(20).optional(), better: z.array(z.string().max(20)).max(40).optional() }).optional() }).parse(req.body);
    return decideGate(req.params.id, body.decision, body.feedback, body.selected, body.choices, body.more);
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/retry', async (req) => {
    const body = z.object({ note: z.string().max(4000).default(''), rewriteTests: z.boolean().default(false) }).parse(req.body ?? {});
    return retry(req.params.id, body.note, body.rewriteTests);
  });

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>('/api/projects/:id/artifact', async (req, reply) => {
    const project = loadProject(req.params.id);
    const rel = req.query.path ?? '';
    if (!project || !ARTIFACT_RE.test(rel) || rel.includes('..')) return reply.code(404).send({ error: 'Not found' });
    const abs = path.resolve(project.workspace, rel);
    try {
      // realpath defeats symlinks that point outside the workspace
      const real = fs.realpathSync(abs);
      if (!real.startsWith(fs.realpathSync(project.workspace) + path.sep)) return reply.code(404).send({ error: 'Not found' });
      return { path: rel, content: fs.readFileSync(real, 'utf8').slice(0, 500_000) };
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
  });

  app.get<{ Params: { id: string; runId: string } }>('/api/projects/:id/runs/:runId/log', async (req, reply) => {
    if (!isValidId(req.params.id) || !isValidId(req.params.runId)) return reply.code(404).send({ error: 'Not found' });
    return { log: readRunLog(req.params.id, req.params.runId).slice(-200_000) };
  });

  app.get<{ Params: { id: string; runId: string } }>('/api/projects/:id/runs/:runId/diary', async (req, reply) => {
    if (!isValidId(req.params.id) || !isValidId(req.params.runId)) return reply.code(404).send({ error: 'Not found' });
    return { diary: diaryOf(mustLoad(req.params.id), req.params.runId), shots: shotsOf(req.params.id, req.params.runId) };
  });

  // Live updates (Server-Sent Events).
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    reply.raw.write(': connected\n\n');
    const unsubscribe = subscribe((event) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`));
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  if (opts.serveWeb !== false) {
    const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../dist/web');
    if (fs.existsSync(webDir)) {
      await app.register(fastifyStatic, { root: webDir });
      app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html')));
    }
  }

  // Projects left idle (for example after a restart) continue where they were.
  for (const p of listProjects()) if (p.status === 'idle') kick(p.id);
  return app;
}
