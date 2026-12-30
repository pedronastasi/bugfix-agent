// The requests the check before each run sends, in each format (specs/002 § The fence is tested).
import type { Format } from './providers.ts';

const messages = [{ role: 'user', content: 'hello' }];

/** A plain, well-formed request, which must pass. */
export const plainRequest = (format: Format, model: string): Record<string, unknown> =>
  ({
    messages: { model, max_tokens: 1, messages },
    responses: { model, store: false, input: messages },
    completions: { model, messages },
  })[format];

/** A tool the provider would run on its own servers, which must not pass. */
export const PROVIDERS_TOOL: Record<Format, Record<string, unknown>> = {
  messages: { type: 'web_fetch_20260318', name: 'web_fetch' },
  responses: { type: 'web_search' },
  completions: { type: 'openrouter:web_search' },
};
