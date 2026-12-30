// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { describe, expect, it } from 'vitest';
import type { Format } from '../../src/fence/providers.ts';
import { brokenRule, isPath } from '../../src/fence/rules.ts';
import { plainRequest, PROVIDERS_TOOL } from '../../src/fence/samples.ts';

type Json = Record<string, unknown>;
type Case = [name: string, body: unknown, rule?: string];

const plain = (format: Format, more: Json = {}): Json => ({
  ...plainRequest(format, 'm'),
  ...more,
});
const DATA = 'data:image/png;base64,AA==';
const ADDRESS = 'https://example.com/?q=secret';
const schema = { type: 'object' };

const messages = (() => {
  const say = (...content: unknown[]) =>
    plain('messages', { messages: [{ role: 'user', content }] });
  const image = (source: object) => ({ type: 'image', source });
  const result = (content: unknown) => ({ type: 'tool_result', tool_use_id: 't', content });
  const inline = { type: 'base64', media_type: 'image/png', data: 'AA==' };
  const tool = { name: 'read', description: 'Reads', input_schema: schema };
  const withTools = (...tools: unknown[]) => plain('messages', { tools });
  return {
    passed: [
      ['a tool of ours', withTools(tool, { ...tool, type: 'custom' })],
      ['an image inside the request', say(image(inline))],
      ['an image inside a tool result', say(result([image(inline)]))],
      [
        'a tool input that only looks like a file by address',
        say({ type: 'tool_use', id: 't', name: 'read', input: image({ type: 'url', url: 'x' }) }),
      ],
      ['a system prompt in blocks', plain('messages', { system: [{ type: 'text', text: 'a' }] })],
      [
        'the effort of one turn',
        plain('messages', {
          messages: [{ role: 'system', content: [], output_config: { effort: 'high' } }],
        }),
      ],
    ],
    refused: [
      ['an MCP server', plain('messages', { mcp_servers: [] }), 'field'],
      ['a container', plain('messages', { container: 'c' }), 'field'],
      ['a stored thread', plain('messages', { thread: { type: 'create' } }), 'field'],
      ['a second model', plain('messages', { fallbacks: [{ model: 'n' }] }), 'field'],
      ['store', plain('messages', { store: true }), 'field'],
      ['no messages', { model: 'm' }, 'message'],
      [
        'a message field that does not exist',
        plain('messages', { messages: [{ role: 'user', content: 'a', to: 'b' }] }),
        'message',
      ],
      ['a typed tool with a schema', withTools({ ...tool, type: 'web_fetch_20260318' }), 'tool'],
      ['a tool type of null', withTools({ ...tool, type: null }), 'tool'],
      ['a tool field that does not exist', withTools({ ...tool, runs_at: 'x' }), 'tool'],
      ['one bad tool after a good one', withTools(tool, PROVIDERS_TOOL.messages), 'tool'],
      ['tools that are not a list', plain('messages', { tools: { 0: tool } }), 'tool'],
      ['a block with the name of an inherited field', say({ type: 'constructor' }), 'block'],
      ['a stored file', say({ type: 'container_upload', file_id: 'f' }), 'block'],
      ['a document', say({ type: 'document', source: { type: 'url', url: ADDRESS } }), 'block'],
      ['a tool added in a block', say({ type: 'tool_addition', tool: {} }), 'block'],
      ['an image by address', say(image({ type: 'url', url: ADDRESS })), 'source'],
      ['an image by file id', say(image({ type: 'file', file_id: 'f' })), 'source'],
      ['an image with an address too', say(image({ ...inline, url: ADDRESS })), 'source'],
      [
        'an image by address in a tool result',
        say(result([image({ type: 'url', url: ADDRESS })])),
        'source',
      ],
      [
        'an image by address in the system prompt',
        plain('messages', { system: [image({ type: 'url', url: ADDRESS })] }),
        'source',
      ],
    ],
  } satisfies Record<string, Case[]>;
})();

const responses = (() => {
  const items = (...input: unknown[]) => plain('responses', { input });
  const say = (...content: unknown[]) => items({ role: 'user', content });
  const image = (url: string) => ({ type: 'input_image', detail: 'auto', image_url: url });
  const output = (value: unknown) => ({
    type: 'function_call_output',
    call_id: 'c',
    output: value,
  });
  const tool = { type: 'function', name: 'read', parameters: schema, strict: true };
  const added = (...tools: unknown[]) => items({ type: 'additional_tools', role: 'x', tools });
  const thought = { type: 'reasoning', id: 'rs_1', summary: [] };
  return {
    passed: [
      ['a tool of ours', plain('responses', { tools: [tool] })],
      ['a tool of ours among the items', added(tool)],
      ['an image inside the request', say(image(DATA))],
      ['an image inside a tool result', items(output([image(DATA)]))],
      [
        'what the model thought, sealed',
        items({
          ...thought,
          encrypted_content: 'x',
          summary: [{ type: 'summary_text', text: '' }],
        }),
      ],
      ['its request for it', plain('responses', { include: ['reasoning.encrypted_content'] })],
      ['a change of effort', items({ type: 'configuration_update', reasoning: { effort: 'low' } })],
    ],
    refused: [
      ['store left out', { model: 'm', input: 'a' }, 'store'],
      ['store as true', plain('responses', { store: true }), 'store'],
      ['an earlier response', plain('responses', { previous_response_id: 'r' }), 'field'],
      ['a conversation', plain('responses', { conversation: 'c' }), 'field'],
      ['a saved prompt', plain('responses', { prompt: { id: 'p' } }), 'field'],
      ['work in the background', plain('responses', { background: true }), 'field'],
      ["a stored item's id", items({ type: 'item_reference', id: 'i' }), 'message'],
      ['a thought by its id alone', items(thought), 'store'],
      [
        'more than what was thought',
        plain('responses', { include: ['file_search_call.results'] }),
        'field',
      ],
      ['a typed item that does not exist', items({ type: 'teleport' }), 'message'],
      ['an item type of null', items({ type: null, role: 'user', content: 'a' }), 'message'],
      ['an MCP server', plain('responses', { tools: [{ type: 'mcp', server_url: 'x' }] }), 'tool'],
      [
        'a typed tool with a schema',
        plain('responses', { tools: [{ ...tool, type: 'x' }] }),
        'tool',
      ],
      ["the provider's tool among the items", added(tool, PROVIDERS_TOOL.responses), 'tool'],
      ['a tool without a schema', added({ type: 'function', name: 'a' }), 'tool'],
      ['a file', say({ type: 'input_file', file_url: ADDRESS }), 'block'],
      [
        'a stored file cited',
        say({ type: 'output_text', text: 'a', annotations: [{ file_id: 'f' }] }),
        'block',
      ],
      ['an image by address', say(image(ADDRESS)), 'source'],
      ['an image by file id', say({ type: 'input_image', file_id: 'f' }), 'source'],
      [
        'an image with a file id too',
        say({ type: 'input_image', image_url: DATA, file_id: 'f' }),
        'source',
      ],
      ['an image by address in a tool result', items(output([image(ADDRESS)])), 'source'],
    ],
  } satisfies Record<string, Case[]>;
})();

const completions = (() => {
  const one = (message: object) => plain('completions', { messages: [message] });
  const say = (...content: unknown[]) => one({ role: 'user', content });
  const image = (url: string) => ({ type: 'image_url', image_url: { url } });
  const tool = { type: 'function', function: { name: 'read', parameters: schema } };
  const withTools = (...tools: unknown[]) => plain('completions', { tools });
  const call = { id: 'c', type: 'function', function: { name: 'read', arguments: '{}' } };
  return {
    passed: [
      ['a tool of ours', withTools(tool)],
      ['an image inside the request', say(image(DATA))],
      ['store as false', plain('completions', { store: false })],
      ['a call to a tool', one({ role: 'assistant', content: null, tool_calls: [call] })],
      [
        'what the model thought',
        one({
          ...{ role: 'assistant', content: 'a', reasoning_content: 'b' },
          reasoning_details: [{ type: 'reasoning.encrypted', data: 'c' }],
        }),
      ],
    ],
    refused: [
      ['store as true', plain('completions', { store: true }), 'store'],
      ['a plugin', plain('completions', { plugins: [{ id: 'web' }] }), 'field'],
      ['web search by a field', plain('completions', { web_search_options: {} }), 'field'],
      ['other models', plain('completions', { models: ['n'] }), 'field'],
      ['a saved preset', plain('completions', { preset: 'p' }), 'field'],
      ['a typed tool with a schema', withTools({ ...tool, type: 'x' }), 'tool'],
      ['a tool without a schema', withTools({ type: 'function', function: { name: 'a' } }), 'tool'],
      ["the provider's tool after ours", withTools(tool, PROVIDERS_TOOL.completions), 'tool'],
      ['a role that does not exist', one({ role: 'teleport', content: 'a' }), 'message'],
      ['tools inside a message', one({ role: 'system', content: 'a', tools: [tool] }), 'message'],
      ['a file', say({ type: 'file', file: { file_data: ADDRESS } }), 'block'],
      ['no content', one({ role: 'user' }), 'block'],
      [
        'a call to a tool that is not a function',
        one({ role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'custom' }] }),
        'block',
      ],
      [
        'a thought of a type that does not exist',
        one({ role: 'assistant', content: 'a', reasoning_details: [{ type: 'teleport' }] }),
        'block',
      ],
      ['an image by address', say(image(ADDRESS)), 'source'],
      [
        'an image by address in a tool result',
        one({ role: 'tool', tool_call_id: 'c', content: [image(ADDRESS)] }),
        'source',
      ],
    ],
  } satisfies Record<string, Case[]>;
})();

describe.each([
  ['messages', messages],
  ['responses', responses],
  ['completions', completions],
] as const)('what the gatekeeper passes on in %s (specs/002 V3)', (format, { passed, refused }) => {
  it.each<Case>([['a plain request', plain(format)], ...passed])('passes %s', (_name, body) => {
    expect(brokenRule(body, format, 'm')).toBeUndefined();
  });

  it.each<Case>([
    ['a body that is a list', [], 'json'],
    ['a body that is null', null, 'json'],
    ['a field that does not exist', plain(format, { teleport: true }), 'field'],
    ['a field with an inherited name', JSON.parse('{"model":"m","__proto__":{}}'), 'field'],
    ['another model', plain(format, { model: 'n' }), 'model'],
    ['the model with a suffix', plain(format, { model: 'm:online' }), 'model'],
    ['no model', plain(format, { model: undefined }), 'model'],
    ["the provider's own tool", plain(format, { tools: [PROVIDERS_TOOL[format]] }), 'tool'],
    ...refused,
  ])('refuses %s', (_name, body, rule) => {
    expect(brokenRule(body, format, 'm')).toBe(rule);
  });
});

describe('the one path (specs/002 V3)', () => {
  it.each([
    '/v1/files',
    '/v1/messages/batches',
    '/v1/messages/count_tokens',
    '/v1/messages/../files',
    '/v1/messages?beta=true&x=secret',
    '/v1/messages/',
    '//example.com/v1/messages',
    'http://example.com/v1/messages',
    undefined,
  ])('is not %s', url => {
    expect(isPath(url, '/v1/messages', 'messages')).toBe(false);
  });

  it("is the format's own, with no query but the one its client adds", () => {
    expect(isPath('/v1/messages', '/v1/messages', 'messages')).toBe(true);
    expect(isPath('/v1/messages?beta=true', '/v1/messages', 'messages')).toBe(true);
    expect(isPath('/v1/responses?beta=true', '/v1/responses', 'responses')).toBe(false);
  });
});
