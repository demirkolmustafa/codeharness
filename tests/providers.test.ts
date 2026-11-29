import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkBaseUrl, providerEnv, providerStatuses, removeProvider, setProvider, testProvider } from '../src/server/agents/providers.ts';
import { checkEnv } from '../src/server/agents/env.ts';
import { HOME } from '../src/server/core/store.ts';

const file = path.join(HOME, 'provider-keys.json');
const answer = (status: number, body?: unknown) => (async () => new Response(body === undefined ? null : JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("the owner's own API keys", () => {
  beforeEach(() => fs.rmSync(file, { force: true }));

  it('saves a key in a file only the owner can read, and never reports the key itself', () => {
    setProvider('openrouter', { key: 'sk-or-secret-value-1234' });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const status = providerStatuses().find((p) => p.id === 'openrouter')!;
    expect(status).toMatchObject({ hasKey: true, ending: '1234' });
    expect(JSON.stringify(providerStatuses())).not.toContain('secret-value');
    removeProvider('openrouter');
    expect(providerStatuses().find((p) => p.id === 'openrouter')!.hasKey).toBe(false);
  });

  it('refuses things that are not keys or not safe addresses', () => {
    expect(() => setProvider('openrouter', { key: 'two words' })).toThrow(/API key/);
    expect(() => checkBaseUrl('http://api.example.com/v1')).toThrow(/https/);
    expect(() => checkBaseUrl('https://user:pw@api.example.com/v1')).toThrow();
    expect(checkBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1');
    expect(checkBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
  });

  it('hands keys to OpenCode under the names it reads, and describes a custom provider without the key', async () => {
    setProvider('openrouter', { key: 'sk-or-secret-value-1234' });
    setProvider('nano-gpt', { key: 'nano-secret-value-5678' });
    setProvider('greenference', { key: 'green-secret-value-9999', baseUrl: 'https://api.example.com/v1' });
    expect(providerEnv({})).toEqual({ OPENROUTER_API_KEY: 'sk-or-secret-value-1234', NANO_GPT_API_KEY: 'nano-secret-value-5678', GREENFERENCE_API_KEY: 'green-secret-value-9999' }); // no models known yet
    expect(await testProvider('greenference', answer(200, { data: [{ id: 'model-a' }, { id: 'bad id with spaces' }, { id: 'org/model-b' }] }))).toMatchObject({ ok: true, models: 2 });
    const env = providerEnv({});
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT!);
    expect(config.provider.greenference.options).toEqual({ baseURL: 'https://api.example.com/v1', apiKey: '{env:GREENFERENCE_API_KEY}' });
    expect(Object.keys(config.provider.greenference.models)).toEqual(['model-a', 'org/model-b']);
    expect(env.OPENCODE_CONFIG_CONTENT).not.toContain('green-secret');
    expect(providerEnv({ OPENCODE_CONFIG_CONTENT: '{}' }).OPENCODE_CONFIG_CONTENT).toBeUndefined(); // the owner's own configuration is left alone
    // A project's test commands never receive them.
    expect(Object.keys(checkEnv({ ...env, PATH: '/bin' }, true).env).sort()).toEqual(['OPENCODE_CONFIG_CONTENT', 'PATH']);
  });

  it('reports a refused key, an error and an unreachable service plainly', async () => {
    expect((await testProvider('openrouter')).message).toMatch(/No key/);
    setProvider('openrouter', { key: 'sk-or-secret-value-1234' });
    expect(await testProvider('openrouter', answer(401))).toEqual({ ok: false, message: 'OpenRouter refused this key.' });
    expect((await testProvider('openrouter', answer(500))).message).toMatch(/could not be confirmed/);
    expect(await testProvider('openrouter', answer(200, { data: {} }))).toEqual({ ok: true, message: 'OpenRouter accepted the key.' });
    expect((await testProvider('openrouter', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).message).toMatch(/could not be reached: offline/);
    setProvider('greenference', { key: 'green-secret-value-9999' });
    expect((await testProvider('greenference', answer(200, {}))).message).toMatch(/address/);
  });
});
