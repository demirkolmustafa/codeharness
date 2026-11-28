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
