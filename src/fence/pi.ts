// How Pi is told to call the gatekeeper, and how it is started (ADR-0001).
import { RELAY_PORT } from './paths.ts';
import { PROVIDERS, type Format, type ProviderName } from './providers.ts';

const API: Record<Format, string> = {
  messages: 'anthropic-messages',
  responses: 'openai-responses',
  completions: 'openai-completions',
};

/** Pi's `models.json`. Pi reads the key from the box's `FENCE_KEY`, which holds an invented one. */
export function piModels(name: ProviderName, model: string): object {
  const { base, format } = PROVIDERS[name];
  // Pi adds `/v1` itself in the Messages format only.
  const prefix = format === 'messages' ? base.replace(/\/v1$/, '') : base;
  return {
    providers: {
      [name]: {
        baseUrl: `http://127.0.0.1:${RELAY_PORT}${prefix}`,
        apiKey: '$FENCE_KEY',
        ...(format === 'messages' && {
          // A thread is stored at the provider and a fallback is a second model: both are refused.
          compat: { supportsMessageThreads: false, allowedFallbackModels: [] },
        }),
        // Pi knows Claude at OpenRouter by the Messages format, which is not the one passed on.
        ...(name === 'openrouter' &&
          /^~?anthropic\//.test(model) && {
            models: [
              {
                ...{ id: model, api: API[format], reasoning: true, input: ['text', 'image'] },
                ...{ contextWindow: 200_000, maxTokens: 32_000 },
              },
            ],
          }),
      },
    },
  };
}

/** Nothing is loaded from the code Pi reads, and nothing is asked of a network it does not have. */
export const piCommand = (name: ProviderName, model: string, prompt: string): string[] => [
  ...['pi', '--offline', '--no-session', '--no-extensions', '--no-mcp', '--no-approve'],
  ...['--thinking', 'high', '--provider', name, '--model', model, '--mode', 'json'],
  ...['-p', '--', prompt],
];
