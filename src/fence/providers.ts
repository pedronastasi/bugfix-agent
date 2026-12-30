// The providers a caller may choose, and where each one is (specs/002 § The providers are a list in
// the code). A new one is a row here, with its tests.

export type Format = 'messages' | 'responses' | 'completions';

export type Provider = {
  /** For people. */
  title: string;
  /** The only host the gatekeeper connects to. */
  host: string;
  /** What comes before the format's path in every address of this provider. */
  base: string;
  /** The only path the gatekeeper passes on. */
  path: string;
  format: Format;
  /** The header the provider reads the key from, and what goes before the key in it. */
  key: { header: 'x-api-key' | 'authorization'; before: string };
  /** Fields the gatekeeper adds to every request. */
  adds?: Record<string, unknown>;
  /** Parts of a model's name that make the provider do more than run a model. */
  notModels?: RegExp;
};

const BEARER = { header: 'authorization', before: 'Bearer ' } as const;

export const PROVIDERS = {
  anthropic: {
    title: 'Anthropic',
    host: 'api.anthropic.com',
    base: '/v1',
    path: '/v1/messages',
    format: 'messages',
    key: { header: 'x-api-key', before: '' },
  },
  openai: {
    title: 'OpenAI',
    host: 'api.openai.com',
    base: '/v1',
    path: '/v1/responses',
    format: 'responses',
    key: BEARER,
  },
  deepseek: {
    title: 'DeepSeek',
    host: 'api.deepseek.com',
    base: '',
    path: '/chat/completions',
    format: 'completions',
    key: BEARER,
  },
  openrouter: {
    title: 'OpenRouter',
    host: 'openrouter.ai',
    base: '/api/v1',
    path: '/api/v1/chat/completions',
    format: 'completions',
    key: BEARER,
    // An account can search the web on every request. This turns it off, as OpenRouter's
    // documentation of plugins says (read on 2026-12-30).
    adds: { plugins: [{ id: 'web', enabled: false }] },
    // The first searches the web. The second is a prompt, tools and models saved in the account.
    notModels: /:online\b|@preset\//,
  },
} as const satisfies Record<string, Provider>;

export type ProviderName = keyof typeof PROVIDERS;

/** Stops the run when the settings name no provider of the list, or a model that is not only one. */
export function chosen(name: string, model: string): Provider {
  if (!Object.hasOwn(PROVIDERS, name))
    throw new Error(`the provider must be one of: ${Object.keys(PROVIDERS).join(', ')}`);
  const provider: Provider = PROVIDERS[name as ProviderName];
  if (!model) throw new Error('no model is set');
  if (provider.notModels?.test(model))
    throw new Error(`${provider.title} does more than run a model when it is given that name`);
  return provider;
}
