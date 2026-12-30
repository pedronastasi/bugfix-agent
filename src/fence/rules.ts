// What the gatekeeper passes on (specs/002 § The gatekeeper refuses what it does not recognise).
//
// Every list holds what is allowed, never what is not: a feature nobody has read about is refused.
// The lists come from recorded requests of the Claude Code version the Dockerfile pins.

export const PATHS = ['/v1/messages', '/v1/messages/count_tokens'] as const;

/** Bytes. Less than the API's own limit, and enough for any prompt. */
export const MAX_BODY = 32 * 1024 * 1024;

const FIELDS = new Set([
  'model',
  'messages',
  'system',
  'tools',
  'tool_choice',
  'metadata',
  'max_tokens',
  'stop_sequences',
  'temperature',
  'top_p',
  'top_k',
  'thinking',
  'context_management',
  'output_config',
  'cache_control',
  'stream',
]);

const MESSAGE_FIELDS = new Set(['role', 'content', 'output_config']);

const TOOL_FIELDS = new Set([
  'name',
  'description',
  'input_schema',
  'type',
  'cache_control',
  'strict',
  'defer_loading',
  'eager_input_streaming',
  'input_examples',
]);

/** Blocks that hold their content themselves. `image` and `document` are checked further. */
const BLOCKS = new Set([
  'text',
  'image',
  'document',
  'thinking',
  'redacted_thinking',
  'tool_use',
  'tool_result',
  'tool_reference',
]);

const SOURCES: Record<string, Set<string>> = {
  base64: new Set(['type', 'media_type', 'data']),
  text: new Set(['type', 'media_type', 'data']),
};

export type Rule =
  | 'method'
  | 'path'
  | 'encoding'
  | 'size'
  | 'json'
  | 'credential'
  | 'field'
  | 'message'
  | 'tool'
  | 'block'
  | 'source'
  | 'limit';

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const onlyHas = (value: Json, allowed: Set<string>) =>
  Object.keys(value).every(key => allowed.has(key));

/** The path without its query, or nothing when it is not one the gatekeeper passes on. */
export function knownPath(url: string | undefined): string | undefined {
  return PATHS.find(path => url === path || url === `${path}?beta=true`);
}

/** A tool the box runs: described by its own schema, and of no type the API defines. */
function toolIsOurs(tool: unknown): boolean {
  return (
    isObject(tool) &&
    onlyHas(tool, TOOL_FIELDS) &&
    isObject(tool.input_schema) &&
    (!('type' in tool) || tool.type === 'custom')
  );
}

function brokenBlock(block: unknown): Rule | undefined {
  if (!isObject(block) || typeof block.type !== 'string' || !BLOCKS.has(block.type)) return 'block';
  if (block.type === 'image' || block.type === 'document') {
    const { source } = block;
    if (!isObject(source) || typeof source.type !== 'string') return 'source';
    // A document may be made of blocks, each checked like any other.
    if (source.type === 'content' && block.type === 'document') {
      if (!onlyHas(source, new Set(['type', 'content']))) return 'source';
      return brokenContent(source.content);
    }
    const allowed = Object.hasOwn(SOURCES, source.type) ? SOURCES[source.type] : undefined;
    if (!allowed || !onlyHas(source, allowed) || typeof source.data !== 'string') return 'source';
  }
  // A tool's input is not looked at: to the API it is plain data.
  if (block.type === 'tool_result' && 'content' in block) return brokenContent(block.content);
  return undefined;
}

function brokenContent(content: unknown): Rule | undefined {
  if (typeof content === 'string') return undefined;
  if (!Array.isArray(content)) return 'block';
  for (const block of content) {
    const broken = brokenBlock(block);
    if (broken) return broken;
  }
  return undefined;
}

/** The first rule a body breaks, or nothing when all of them hold. */
export function brokenRule(body: unknown): Rule | undefined {
  if (!isObject(body)) return 'json';
  if (!onlyHas(body, FIELDS)) return 'field';
  if (!Array.isArray(body.messages)) return 'message';
  for (const message of body.messages as unknown[]) {
    if (!isObject(message) || !onlyHas(message, MESSAGE_FIELDS)) return 'message';
    const broken = brokenContent(message.content);
    if (broken) return broken;
  }
  if ('system' in body) {
    const broken = brokenContent(body.system);
    if (broken) return broken;
  }
  if ('tools' in body && !(Array.isArray(body.tools) && body.tools.every(toolIsOurs)))
    return 'tool';
  return undefined;
}
