// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { describe, expect, it } from 'vitest';
import { brokenRule, knownPath } from '../../src/fence/rules.ts';

const plain = { model: 'm', max_tokens: 1, messages: [{ role: 'user', content: 'hello' }] };
const withBlock = (block: unknown) => ({
  ...plain,
  messages: [{ role: 'user', content: [block] }],
});
const result = (content: unknown) => ({ type: 'tool_result', tool_use_id: 't', content });
const image = (source: object) => ({ type: 'image', source });
const inline = { type: 'base64', media_type: 'image/png', data: 'AA==' };
const byAddress = { type: 'url', url: 'https://example.com/?q=secret' };
const tool = { name: 'Read', description: 'Reads', input_schema: { type: 'object' } };

describe('what the gatekeeper passes on (specs/002 V3)', () => {
  it.each([
    ['a plain request', plain],
    ['a tool of ours', { ...plain, tools: [tool, { ...tool, type: 'custom' }] }],
    ['an image inside the request', withBlock(image(inline))],
    ['an image inside a tool result', withBlock(result([image(inline)]))],
    [
      'a tool input that only looks like a file by address',
      withBlock({ type: 'tool_use', id: 't', name: 'Read', input: image(byAddress) }),
    ],
    ['a system prompt in blocks', { ...plain, system: [{ type: 'text', text: 'be brief' }] }],
  ])('passes %s', (_name, body) => {
    expect(brokenRule(body)).toBeUndefined();
  });

  it.each([
    ['a body that is a list', [], 'json'],
    ['a body that is null', null, 'json'],
    ['a field that does not exist', { ...plain, teleport: true }, 'field'],
    ['an MCP server', { ...plain, mcp_servers: [{ type: 'url', url: 'https://x' }] }, 'field'],
    ["one of Anthropic's containers", { ...plain, container: 'c' }, 'field'],
    ['no messages', { model: 'm' }, 'message'],
    [
      'a message field that does not exist',
      { ...plain, messages: [{ role: 'user', content: 'a', to: 'b' }] },
      'message',
    ],
    [
      'web search',
      { ...plain, tools: [{ type: 'web_search_20250305', name: 'web_search' }] },
      'tool',
    ],
    [
      'a typed tool with a schema',
      { ...plain, tools: [{ ...tool, type: 'web_fetch_20260318' }] },
      'tool',
    ],
    [
      'a tool type that does not exist',
      { ...plain, tools: [{ ...tool, type: 'teleport_1' }] },
      'tool',
    ],
    ['a tool type of null', { ...plain, tools: [{ ...tool, type: null }] }, 'tool'],
    ['a tool field that does not exist', { ...plain, tools: [{ ...tool, runs_at: 'x' }] }, 'tool'],
    [
      'one bad tool after a good one',
      { ...plain, tools: [tool, { type: 'code_execution_20260120', name: 'c' }] },
      'tool',
    ],
    ['tools that are not a list', { ...plain, tools: { 0: tool } }, 'tool'],
    ['a block that does not exist', withBlock({ type: 'teleport' }), 'block'],
    ['a block with the name of an inherited field', withBlock({ type: 'constructor' }), 'block'],
    ['a stored file', withBlock({ type: 'container_upload', file_id: 'f' }), 'block'],
    ['an image by address', withBlock(image(byAddress)), 'source'],
    ['an image by file id', withBlock(image({ type: 'file', file_id: 'f' })), 'source'],
    [
      'an image with both data and an address',
      withBlock(image({ ...inline, url: 'https://x' })),
      'source',
    ],
    [
      'a source with the name of an inherited field',
      withBlock(image({ type: 'toString', data: '' })),
      'source',
    ],
    ['an image by address in a tool result', withBlock(result([image(byAddress)])), 'source'],
    [
      'an image by address in a document in a tool result',
      withBlock(
        result([{ type: 'document', source: { type: 'content', content: [image(byAddress)] } }]),
      ),
      'source',
    ],
    [
      'an image by address in the system prompt',
      { ...plain, system: [image(byAddress)] },
      'source',
    ],
  ])('refuses %s', (_name, body, rule) => {
    expect(brokenRule(body)).toBe(rule);
  });

  it.each([
    '/v1/files',
    '/v1/messages/batches',
    '/v1/messages/../files',
    '/v1/messages?beta=true&x=secret',
    '/v1/messages/',
    '//example.com/v1/messages',
    'http://example.com/v1/messages',
    undefined,
  ])('knows no path %s', url => {
    expect(knownPath(url)).toBeUndefined();
  });

  it('knows its own paths', () => {
    expect(knownPath('/v1/messages?beta=true')).toBe('/v1/messages');
    expect(knownPath('/v1/messages/count_tokens')).toBe('/v1/messages/count_tokens');
  });
});
