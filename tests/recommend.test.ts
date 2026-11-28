import { describe, expect, it } from 'vitest';
import { isNewer } from '../src/server/agents/catalog.ts';
import { recommendSetup } from '../src/shared/recommend.ts';

const tiers = {
  claude: { strong: 'opus', balanced: 'sonnet', fast: 'sonnet' },
  codex: { strong: 'cx-strong', balanced: 'cx-mid', fast: 'cx-fast' },
  gemini: { strong: 'g-pro', balanced: 'auto', fast: 'g-flash' },
};

describe('recommended setup', () => {
  it('uses the strongest tier for decisions and judging, balanced for building, fast for repeated runs', () => {
    const r = recommendSetup(['claude', 'codex', 'gemini', 'mock'], tiers)!;
    expect(r.roles.architect).toMatchObject({ agent: 'claude', model: 'opus' });
    expect(r.roles.backend).toMatchObject({ agent: 'codex', model: 'cx-mid' });
    expect(r.roles.persona_tester).toMatchObject({ agent: 'gemini', model: 'g-flash' });
    expect(r.fallbacks.backend.map((f) => `${f.agent}:${f.model}`)).toEqual(['claude:sonnet', 'gemini:auto']); // same tier on other tools
  });

  it('never has a checker on the same tool as what it checks, when there is a choice', () => {
    for (const available of [['claude', 'codex', 'gemini'], ['claude', 'codex'], ['claude', 'gemini'], ['codex', 'gemini']] as const) {
      const r = recommendSetup([...available], tiers)!;
      expect(r.roles.reviewer.agent, available.join('+')).not.toBe(r.roles.backend.agent);
      expect(r.roles.tester.agent, available.join('+')).not.toBe(r.roles.backend.agent);
      expect(r.roles.pentester.agent, available.join('+')).not.toBe(r.roles.security.agent);
    }
  });

  it('still works with one tool, separating roles by model tier instead, and with none says nothing', () => {
    const r = recommendSetup(['claude'], tiers)!;
    expect(r.roles.reviewer).toMatchObject({ agent: 'claude', model: 'opus' });
    expect(r.roles.backend).toMatchObject({ agent: 'claude', model: 'sonnet' });
    expect(r.fallbacks.backend).toEqual([]);
    expect(recommendSetup(['mock'], tiers)).toBeUndefined();
  });

  it('compares versions numerically', () => {
    expect(isNewer('0.172.0', 'codex-cli 0.153.4')).toBe(true);
    expect(isNewer('2.1.332', '2.1.323 (Claude Code)')).toBe(true);
    expect(isNewer('0.58.0', '0.58.0')).toBe(false);
    expect(isNewer('0.9.0', '0.10.0')).toBe(false);
    expect(isNewer('', '1.0.0')).toBe(false);
  });

  it('can be saved when only some tools are installed', async () => {
    const { buildApp } = await import('../src/server/http/app.ts');
    const { defaultSettings } = await import('../src/server/agents/registry.ts');
    const app = await buildApp({ port: 4317, serveWeb: false });
    const rec = recommendSetup(['claude', 'codex'], tiers)!;
    const settings = { ...defaultSettings(), ...rec, tiers: { claude: tiers.claude, codex: tiers.codex } };
    const res = await app.inject({ method: 'PUT', url: '/api/settings', headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' }, payload: JSON.stringify(settings) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().roles.backend).toMatchObject({ agent: 'codex', model: 'cx-mid' });
    await app.close();
  });

  it('updates a tool with its own update command when asked, and reports what happened', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { buildApp } = await import('../src/server/http/app.ts');
    const { defaultSettings } = await import('../src/server/agents/registry.ts');
    const { saveSettings } = await import('../src/server/core/store.ts');
    // A stand-in for a tool: it records how it was called, and reports a new version afterwards.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-tool-'));
    const tool = path.join(dir, 'codex');
    fs.writeFileSync(tool, `#!/bin/sh\nif [ "$1" = "update" ]; then echo "updating from $(cat ${dir}/v 2>/dev/null || echo 0.1.0)"; echo 9.9.9 > ${dir}/v; exit 0; fi\nif [ "$1" = "--version" ]; then echo "codex-cli $(cat ${dir}/v 2>/dev/null || echo 0.1.0)"; exit 0; fi\nexit 0\n`, { mode: 0o755 });
    const settings = defaultSettings();
    settings.agents.codex.command = tool;
    saveSettings(settings);
    const app = await buildApp({ port: 4317, serveWeb: false });
    const res = await app.inject({ method: 'POST', url: '/api/agents/codex/update', headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' }, payload: '{}' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, version: 'codex-cli 9.9.9', newerVersion: null });
    expect(res.json().output).toContain('updating from 0.1.0');
    const bad = await app.inject({ method: 'POST', url: '/api/agents/notatool/update', headers: { host: '127.0.0.1:4317', 'content-type': 'application/json' }, payload: '{}' });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
