import fs from 'node:fs';
import path from 'node:path';
import { PROVIDER_IDS, PROVIDER_INFO, type ProviderId, type ProviderStatus } from '../../shared/providers.ts';
import { HOME } from '../core/store.ts';

// The owner's own API keys. They live in their own file, readable only by the
// owner's user account, and are never sent to the browser, written to a log or
// given to a project's test commands. They are handed to the OpenCode tool
// alone, as environment variables, when it starts.
//
// This is a plain file, not an encrypted store: any program running as the
// same user can read it, exactly like the sign-in files of the agent tools.

interface Stored {
  key?: string;
  baseUrl?: string;
  models?: string[];
}

const file = () => path.join(HOME, 'provider-keys.json');

function read(): Partial<Record<ProviderId, Stored>> {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<Record<ProviderId, Stored>>;
  } catch {
    return {};
  }
}

function write(data: Partial<Record<ProviderId, Stored>>): void {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file());
  fs.chmodSync(file(), 0o600);
}

const baseUrlOf = (id: ProviderId, s: Stored | undefined) => PROVIDER_INFO[id].baseUrl ?? s?.baseUrl;

export function providerStatuses(): ProviderStatus[] {
  const data = read();
  return PROVIDER_IDS.map((id) => {
    const s = data[id];
    return { id, hasKey: !!s?.key, ending: s?.key ? s.key.slice(-4) : undefined, baseUrl: baseUrlOf(id, s), models: s?.models };
  });
}

/** Only https addresses, or this computer for a model server run locally. */
export function checkBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('That is not a complete web address. It should look like https://api.example.com/v1');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('The address must start with https:// so the key is not sent unprotected.');
  if (url.username || url.password || url.search || url.hash) throw new Error('The address must not contain a user name, a question mark or a # part.');
  return url.toString().replace(/\/+$/, '');
}

export function setProvider(id: ProviderId, input: { key?: string; baseUrl?: string }): void {
  const data = read();
  const s: Stored = { ...data[id] };
  if (input.key !== undefined) {
    const key = input.key.trim();
    if (key.length < 8 || key.length > 500 || /\s/.test(key)) throw new Error('That does not look like an API key: it should be one unbroken piece of text.');
    s.key = key;
  }
  if (input.baseUrl !== undefined && !PROVIDER_INFO[id].baseUrl) {
    const next = checkBaseUrl(input.baseUrl);
    if (next !== s.baseUrl) s.models = undefined; // a different service has different models
    s.baseUrl = next;
  }
  data[id] = s;
  write(data);
}

export function removeProvider(id: ProviderId): void {
  const data = read();
  delete data[id];
  write(data);
}

export interface ProviderTest {
  ok: boolean;
  message: string;
  models?: number;
}

/** Ask the provider whether it accepts the key. For a custom provider this also learns which models it offers. */
export async function testProvider(id: ProviderId, fetcher: typeof fetch = fetch): Promise<ProviderTest> {
  const data = read();
  const s = data[id];
  const info = PROVIDER_INFO[id];
  const base = baseUrlOf(id, s);
  if (!s?.key) return { ok: false, message: 'No key is saved yet.' };
  if (!base) return { ok: false, message: `Enter the address of the ${info.label} API first.` };
  const get = async (p: string) => {
    const res = await fetcher(`${base}${p}`, { headers: { Authorization: `Bearer ${s.key}` }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
    return { status: res.status, body: res.ok ? ((await res.json().catch(() => undefined)) as unknown) : undefined };
  };
  try {
    const check = await get(info.keyCheckPath);
    if (check.status === 401 || check.status === 403) return { ok: false, message: `${info.label} refused this key.` };
    if (check.status < 200 || check.status >= 300) return { ok: false, message: `${info.label} answered with an error (${check.status}), so the key could not be confirmed.` };
    if (info.baseUrl) return { ok: true, message: `${info.label} accepted the key.` };
    // A custom provider: its list of models is what makes it usable.
    const list = (check.body as { data?: { id?: unknown }[] } | undefined)?.data;
    const models = Array.isArray(list) ? list.map((m) => m?.id).filter((m): m is string => typeof m === 'string' && /^[\w.:/@-]{1,120}$/.test(m)).slice(0, 300) : [];
    if (models.length === 0) return { ok: false, message: `${info.label} answered, but not with a list of models in the usual format, so its models cannot be offered.` };
    s.models = models;
    write(data);
    return { ok: true, message: `${info.label} answered and offers ${models.length} model(s).`, models: models.length };
  } catch (err) {
    return { ok: false, message: `${info.label} could not be reached: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * What OpenCode needs to use the owner's keys: the keys as environment
 * variables, and a description of any custom provider. The description names
 * the variable that holds the key; it never contains the key itself.
 */
export function providerEnv(existing: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const data = read();
  const env: Record<string, string> = {};
  for (const id of PROVIDER_IDS) if (data[id]?.key) env[PROVIDER_INFO[id].env] = data[id]!.key!;
  const custom = PROVIDER_IDS.filter((id) => !PROVIDER_INFO[id].baseUrl && data[id]?.key && data[id]?.baseUrl && data[id]?.models?.length);
  if (custom.length > 0 && !existing.OPENCODE_CONFIG_CONTENT) {
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      provider: Object.fromEntries(
        custom.map((id) => [
          id,
          {
            npm: '@ai-sdk/openai-compatible',
            name: PROVIDER_INFO[id].label,
            options: { baseURL: data[id]!.baseUrl, apiKey: `{env:${PROVIDER_INFO[id].env}}` },
            models: Object.fromEntries(data[id]!.models!.map((m) => [m, { name: m }])),
          },
        ]),
      ),
    });
  }
  return env;
}
