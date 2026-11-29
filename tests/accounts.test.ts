import { describe, expect, it } from 'vitest';
import type { Project, Settings } from '../src/shared/types.ts';
import { ROLES } from '../src/shared/types.ts';
import { accountKey, clearLimit, listAccounts, looksLikeLimit } from '../src/server/agents/accounts.ts';
import { defaultSettings } from '../src/server/agents/registry.ts';
import { loadProject, saveSettings } from '../src/server/core/store.ts';
import { createProject, retry, whenSettled } from '../src/server/engine/orchestrator.ts';
import { buildApp } from '../src/server/http/app.ts';

// Two simulated accounts: "first" always reports a usage limit, "second" works.
function settingsWith(fallback: boolean): Settings {
  const s = defaultSettings();
  s.profiles = [
    { id: 'first', label: 'First account', agent: 'mock', env: { MOCK_LIMIT: '1' } },
    { id: 'second', label: 'Second account', agent: 'mock', env: {} },
  ];
  for (const role of ROLES) {
    s.roles[role] = { agent: 'mock', model: '', profile: 'first' };
    s.fallbacks[role] = fallback ? [{ agent: 'mock', model: '', profile: 'second' }] : [];
  }
  return s;
}

describe('account switching and usage', () => {
  it('only treats failed runs that mention limits as a limit', () => {
    expect(looksLikeLimit(1, 'Error: usage limit reached')).toBe(true);
    expect(looksLikeLimit(1, 'HTTP 429 Too Many Requests')).toBe(true);
    expect(looksLikeLimit(0, 'I implemented the rate limit middleware')).toBe(false);
    expect(looksLikeLimit(1, 'TypeError: x is not a function')).toBe(false);
  });

  it('stops with a clear message when every account for a role is limited, and resumes after the limit is cleared', async () => {
    saveSettings(settingsWith(false));
    const p = await createProject({ name: 'No fallback', idea: 'x', autonomy: 'autonomous', demo: false });
    await whenSettled(p.id);
    let loaded = loadProject(p.id) as Project;
    expect(loaded.status).toBe('failed');
    expect(loaded.error).toMatch(/reached its usage limit/);
    expect(listAccounts().find((a) => a.key === 'mock:first')?.limitedUntil).toBeDefined();

    // the account is resting: a retry does not even start the tool again
    const runsBefore = loaded.runs.length;
    retry(p.id);
    await whenSettled(p.id);
    loaded = loadProject(p.id) as Project;
    expect(loaded.runs.length).toBe(runsBefore);
    clearLimit('mock:first');
  });

  it('switches to the fallback account once and keeps using it, recording usage per account', async () => {
    saveSettings(settingsWith(true));
    const p = await createProject({ name: 'With fallback', idea: 'x', autonomy: 'autonomous', demo: false });
    await whenSettled(p.id);
    const loaded = loadProject(p.id) as Project;
    expect(loaded.status).toBe('awaiting_answers');
    expect(loaded.runs.map((r) => `${r.profile}:${r.status}`)).toEqual(['First account:error', 'Second account:ok']);
    expect(loaded.runs[0]!.note).toMatch(/Usage limit reached on mock:first/);
    const second = listAccounts().find((a) => a.key === accountKey({ agent: 'mock', model: '', profile: 'second' }))!;
    expect(second.runs).toBe(1);
    expect(second.inputTokens).toBe(1000);
    expect(second.limitedUntil).toBeUndefined();
  });

  it('refuses profile variables that could change which program runs', async () => {
    const app = await buildApp({ port: 4317, serveWeb: false });
    const put = (env: Record<string, string>) => {
      const s = settingsWith(false);
      s.profiles[0]!.env = env;
      return app.inject({ method: 'PUT', url: '/api/settings', headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' }, payload: JSON.stringify(s) });
    };
    expect((await put({ CLAUDE_CONFIG_DIR: '/tmp/a' })).statusCode).toBe(200);
    expect((await put({ PATH: '/tmp/evil' })).statusCode).toBe(400);
    expect((await put({ LD_PRELOAD: '/tmp/evil.so' })).statusCode).toBe(400);
    expect((await put({ NODE_OPTIONS: '--require /tmp/x' })).statusCode).toBe(400);
    await app.close();
  });
});

describe('checking an account after a manual limit reset', () => {
  it('keeps a still-limited account resting and frees one that answers', async () => {
    const { markLimited, isLimited } = await import('../src/server/agents/accounts.ts');
    const s = settingsWith(true);
    saveSettings(s);
    const app = await buildApp({ port: 4317, serveWeb: false });
    const check = (key: string, afterReset: boolean) =>
      app.inject({ method: 'POST', url: `/api/accounts/${key}/check`, headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' }, payload: JSON.stringify({ afterReset }) });
    // The check endpoint refuses the simulated agent, so use a real agent id with a command that cannot hit a limit.
    s.agents.codex.command = 'true';
    saveSettings(s);
    const account = { agent: 'codex' as const, model: '', profile: '' };
    markLimited(account, new Date(Date.now() + 3_600_000));
    expect((await check('codex:default', false)).statusCode).toBe(409); // resting: no request is sent
    const res = await check('codex:default', true);
    expect(res.json().ok).toBe(true);
    expect(isLimited(account)).toBe(false); // the tool answered, so the account is back in use

    await app.close();
  });
});

describe('choosing among several accounts before a limit is hit', () => {
  const acct = (profile: string) => ({ agent: 'mock' as const, model: '', profile });
  const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

  async function seed(windows: Record<string, { utilization: number; resetsAt?: string }>) {
    const { saveAccounts } = await import('../src/server/core/store.ts');
    saveAccounts(Object.fromEntries(Object.entries(windows).map(([p, w]) => [`mock:${p}`, { key: `mock:${p}`, agent: 'mock', profile: p, runs: 0, seconds: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, windows: { seven_day: w } }])) as never);
  }

  it('avoids an account that is nearly full, then prefers the allowance that expires soonest', async () => {
    const { orderAccounts } = await import('../src/server/engine/runner.ts');
    await seed({ a: { utilization: 0.97, resetsAt: soon(100) }, b: { utilization: 0.4, resetsAt: soon(90) }, c: { utilization: 0.6, resetsAt: soon(20) } });
    const chain = [acct('a'), acct('b'), acct('c'), { agent: 'codex' as const, model: '', profile: '' }];
    const order = (s: { switchThreshold: number; preferSoonestReset: boolean }) => orderAccounts(chain, chain[0]!, s).map((a) => `${a.agent}:${a.profile}`);
    expect(order({ switchThreshold: 0.95, preferSoonestReset: true })).toEqual(['mock:c', 'mock:b', 'mock:a', 'codex:']); // c resets soonest; a is nearly full so it goes last
    expect(order({ switchThreshold: 0.95, preferSoonestReset: false })).toEqual(['mock:b', 'mock:c', 'mock:a', 'codex:']); // the owner's order, still avoiding a
    expect(order({ switchThreshold: 1, preferSoonestReset: false })).toEqual(['mock:a', 'mock:b', 'mock:c', 'codex:']); // nothing counts as near its limit
    // a different tool is a fallback for a real limit, never chosen to avoid a nearly full account
    expect(order({ switchThreshold: 0.3, preferSoonestReset: false }).at(-1)).toBe('codex:');
  });

  it('ignores a usage window that has already reset', async () => {
    const { orderAccounts } = await import('../src/server/engine/runner.ts');
    await seed({ a: { utilization: 0.99, resetsAt: soon(-1) }, b: { utilization: 0.2, resetsAt: soon(50) } });
    const chain = [acct('a'), acct('b')];
    expect(orderAccounts(chain, chain[0]!, { switchThreshold: 0.95, preferSoonestReset: false }).map((a) => a.profile)).toEqual(['a', 'b']);
  });

  it('waits for a reset and carries on by itself when told to, and stops when the wait would be too long', async () => {
    const { markLimited } = await import('../src/server/agents/accounts.ts');
    const s = settingsWith(false); // every role on the one account that always reports a limit
    for (const role of ROLES) s.roles[role] = { agent: 'mock', model: '', profile: 'second' }; // use the working account
    s.waitForReset = true;
    s.maxWaitHours = 1;
    saveSettings(s);
    markLimited({ agent: 'mock', model: '', profile: 'second' }, new Date(Date.now() + 700)); // resting for a moment
    const started = Date.now();
    const p = await createProject({ name: 'Waits', idea: 'x', autonomy: 'autonomous', demo: false });
    await new Promise((r) => setTimeout(r, 250));
    expect((loadProject(p.id) as Project).waiting?.reason).toMatch(/reached its usage limit/); // visibly paused, not failed
    await whenSettled(p.id);
    const after = loadProject(p.id) as Project;
    expect(after.status).toBe('awaiting_answers'); // it carried on without anyone pressing anything
    expect(after.waiting).toBeUndefined();
    expect(Date.now() - started).toBeGreaterThanOrEqual(650);

    markLimited({ agent: 'mock', model: '', profile: 'second' }, new Date(Date.now() + 3 * 3_600_000)); // three hours: longer than it may wait
    const q = await createProject({ name: 'Too long', idea: 'x', autonomy: 'autonomous', demo: false });
    await whenSettled(q.id);
    const stopped = loadProject(q.id) as Project;
    expect(stopped.status).toBe('failed');
    expect(stopped.error).toMatch(/longer than the 1 hour\(s\) the harness is set to wait/);
    clearLimit('mock:second');
  });
});

describe('a limit on one model family', () => {
  it('rests only that family on the account, and is ignored when judging another family', async () => {
    const { clearLimit, fullestWindow, isLimited, limitedUntil, markLimited, recordLimits, scopeOfWindow } = await import('../src/server/agents/accounts.ts');
    const on = (model: string) => ({ agent: 'claude' as const, model, profile: 'scoped' });
    expect([scopeOfWindow('seven_day_opus'), scopeOfWindow('seven_day_sonnet'), scopeOfWindow('seven_day'), scopeOfWindow(undefined)]).toEqual(['opus', 'sonnet', undefined, undefined]);
    const until = new Date(Date.now() + 3_600_000);
    markLimited(on('opus'), until, 'opus');
    expect(isLimited(on('opus'))).toBe(true);
    expect(isLimited(on('claude-opus-5-5'))).toBe(true);
    expect(isLimited(on('sonnet'))).toBe(false);
    expect(isLimited(on(''))).toBe(true); // no model named: the tool might pick the limited one
    expect(limitedUntil(on('sonnet'))).toBeUndefined();
    expect(limitedUntil(on('opus'))!.getTime()).toBe(until.getTime());
    recordLimits(on('opus'), { limited: false, windows: { five_hour: { utilization: 0.2 }, seven_day_opus: { utilization: 1 } } });
    expect(fullestWindow(on('sonnet'))).toBe(0.2);
    expect(fullestWindow(on('opus'))).toBe(1);
    clearLimit('claude:scoped');
    expect(isLimited(on('opus'))).toBe(false);
    markLimited(on('sonnet'), until); // a limit with no family rests everything
    expect(isLimited(on('opus'))).toBe(true);
    clearLimit('claude:scoped');
  });
});
