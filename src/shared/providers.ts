/** Providers the owner can bring their own API key for. They are used through the OpenCode tool. */
export const PROVIDER_IDS = ['openrouter', 'nano-gpt', 'greenference'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface ProviderInfo {
  label: string;
  /** The environment variable the key is handed to OpenCode in. */
  env: string;
  /** Fixed address of the provider's API. Absent: the owner types it in. */
  baseUrl?: string;
  /** Path under the base address that answers only to a valid key. */
  keyCheckPath: string;
  plain: string;
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  openrouter: { label: 'OpenRouter', env: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', keyCheckPath: '/key', plain: 'One key for models from many companies.' },
  'nano-gpt': { label: 'NanoGPT', env: 'NANO_GPT_API_KEY', baseUrl: 'https://nano-gpt.com/api/v1', keyCheckPath: '/models', plain: 'Pay-as-you-go access to many models.' },
  greenference: { label: 'Greenference', env: 'GREENFERENCE_API_KEY', keyCheckPath: '/models', plain: 'Connected as an OpenAI-compatible service: it needs the address of its API as well as a key.' },
};

/** What the browser is told about a provider. The key itself never leaves the server. */
export interface ProviderStatus {
  id: ProviderId;
  hasKey: boolean;
  /** Last four characters, so the owner can tell keys apart. */
  ending?: string;
  baseUrl?: string;
  /** Models found the last time the key was tested (custom providers only). */
  models?: string[];
}
