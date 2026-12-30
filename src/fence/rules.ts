// What the gatekeeper passes on (specs/002 § The gatekeeper refuses what it does not recognise).
//
// Every list holds what is allowed, never what is not: a feature nobody has read about is refused.
// The lists come from recorded requests of the Pi version the Dockerfile pins, and from what the
// providers document of the blocks Pi sends back to them as it got them.
import type { Format } from './providers.ts';

/** Bytes. No provider here takes much more, and it is enough for any prompt. */
export const MAX_BODY = 32 * 1024 * 1024;

export type Rule =
  | 'method'
  | 'path'
  | 'encoding'
  | 'size'
  | 'json'
  | 'credential'
  | 'field'
  | 'model'
  | 'store'
  | 'message'
  | 'tool'
  | 'block'
  | 'source'
  | 'limit';

type Json = Record<string, unknown>;
type Check = (value: unknown) => Rule | undefined;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const set = (names: string) => new Set(names.split(' '));

const onlyHas = (value: Json, allowed: Set<string>) =>
  Object.keys(value).every(key => allowed.has(key));

/** The fields listed for a type, or nothing when the type is not listed. */
const listed = (lists: Record<string, Set<string>>, type: unknown) =>
  typeof type === 'string' && Object.hasOwn(lists, type) ? lists[type] : undefined;

/** The first rule broken in a list, or `rule` when it is not a list. */
function each(list: unknown, rule: Rule, check: Check): Rule | undefined {
  if (!Array.isArray(list)) return rule;
  for (const value of list) {
    const broken = check(value);
    if (broken) return broken;
  }
  return undefined;
}

/** An image whose bytes are in the request. Any other address is one the provider would fetch. */
const isInside = (url: unknown) => typeof url === 'string' && url.startsWith('data:');

/** A function the box runs: described by a schema of its own. */
const isFunction = (value: unknown, allowed: Set<string>, schema: string) =>
  isObject(value) && onlyHas(value, allowed) && isObject(value[schema]);

// ---- Anthropic's Messages

const MESSAGES_FIELDS = set('model messages max_tokens stream system tools thinking output_config');
const MESSAGES_MESSAGE = set('role content output_config');
const MESSAGES_TOOL = set(
  'name description input_schema type eager_input_streaming strict cache_control defer_loading',
);
const MESSAGES_BLOCKS = {
  text: set('type text cache_control'),
  image: set('type source cache_control'),
  thinking: set('type thinking signature'),
  redacted_thinking: set('type data'),
  tool_use: set('type id name input'),
  tool_result: set('type tool_use_id content is_error cache_control'),
};
const BASE64 = set('type media_type data');

const messagesBlock: Check = block => {
  if (!isObject(block)) return 'block';
  const fields = listed(MESSAGES_BLOCKS, block.type);
  if (!fields || !onlyHas(block, fields)) return 'block';
  if (block.type === 'image') {
    const { source } = block;
    const inside =
      isObject(source) &&
      source.type === 'base64' &&
      onlyHas(source, BASE64) &&
      typeof source.data === 'string';
    if (!inside) return 'source';
  }
  // A tool's input is not looked at: to the API it is plain data.
  if (block.type === 'tool_result' && 'content' in block) return messagesContent(block.content);
  return undefined;
};

const messagesContent: Check = content =>
  typeof content === 'string' ? undefined : each(content, 'block', messagesBlock);

function brokenMessages(body: Json): Rule | undefined {
  return (
    each(body.messages, 'message', message =>
      isObject(message) && onlyHas(message, MESSAGES_MESSAGE)
        ? messagesContent(message.content)
        : 'message',
    ) ??
    ('system' in body ? messagesContent(body.system) : undefined) ??
    ('tools' in body
      ? each(body.tools, 'tool', tool =>
          isFunction(tool, MESSAGES_TOOL, 'input_schema') &&
          isObject(tool) &&
          (!('type' in tool) || tool.type === 'custom')
            ? undefined
            : 'tool',
        )
      : undefined)
  );
}

// ---- OpenAI's Responses

const RESPONSES_FIELDS = set(
  'model input stream store prompt_cache_key max_output_tokens tools reasoning include',
);
const RESPONSES_ITEMS = {
  message: set('type role content status id phase'),
  reasoning: set('type id summary content encrypted_content status'),
  function_call: set('type id call_id name arguments status'),
  function_call_output: set('type call_id output'),
  additional_tools: set('type role tools'),
  configuration_update: set('type reasoning'),
};
const RESPONSES_TOOL = set('type name description parameters strict');
const RESPONSES_PARTS = {
  input_text: set('type text'),
  output_text: set('type text annotations'),
  input_image: set('type detail image_url'),
};
const REASONING_PARTS = { summary_text: set('type text'), reasoning_text: set('type text') };

const responsesPart: Check = part => {
  if (!isObject(part)) return 'block';
  const fields = listed(RESPONSES_PARTS, part.type);
  if (!fields) return 'block';
  if (part.type === 'input_image')
    return onlyHas(part, fields) && isInside(part.image_url) ? undefined : 'source';
  // An annotation can name a stored file. Pi sends none back.
  if ('annotations' in part && !(Array.isArray(part.annotations) && part.annotations.length === 0))
    return 'block';
  return onlyHas(part, fields) ? undefined : 'block';
};

const responsesContent: Check = content =>
  typeof content === 'string' ? undefined : each(content, 'block', responsesPart);

const reasoningPart: Check = part => {
  const fields = isObject(part) ? listed(REASONING_PARTS, part.type) : undefined;
  return fields && onlyHas(part as Json, fields) ? undefined : 'block';
};

const responsesTools: Check = tools =>
  each(tools, 'tool', tool =>
    isFunction(tool, RESPONSES_TOOL, 'parameters') && isObject(tool) && tool.type === 'function'
      ? undefined
      : 'tool',
  );

const responsesItem: Check = item => {
  if (!isObject(item)) return 'message';
  // A message may leave its type out.
  const type = 'type' in item ? item.type : 'message';
  const fields = listed(RESPONSES_ITEMS, type);
  if (!fields || !onlyHas(item, fields)) return 'message';
  switch (type) {
    case 'message':
      return responsesContent(item.content);
    case 'function_call_output':
      return responsesContent(item.output);
    case 'additional_tools':
      return responsesTools(item.tools);
    case 'reasoning':
      // Without its content, its id would name one that OpenAI stored.
      if (typeof item.encrypted_content !== 'string') return 'store';
      return (
        each(item.summary, 'block', reasoningPart) ??
        (item.content ? each(item.content, 'block', reasoningPart) : undefined)
      );
    default:
      return undefined;
  }
};

function brokenResponses(body: Json): Rule | undefined {
  // OpenAI keeps a response unless it is told not to.
  if (body.store !== false) return 'store';
  if ('include' in body) {
    const known: Check = it => (it === 'reasoning.encrypted_content' ? undefined : 'field');
    const broken = each(body.include, 'field', known);
    if (broken) return broken;
  }
  return (
    each(body.input, 'message', responsesItem) ??
    ('tools' in body ? responsesTools(body.tools) : undefined)
  );
}

// ---- Chat Completions, for DeepSeek and OpenRouter

const COMPLETIONS_FIELDS = set(
  'model messages stream stream_options store max_tokens max_completion_tokens tools thinking ' +
    'reasoning reasoning_effort',
);
const COMPLETIONS_ROLES = set('system user assistant tool');
const COMPLETIONS_MESSAGE = set(
  'role content tool_calls tool_call_id reasoning_content reasoning reasoning_details',
);
const COMPLETIONS_PARTS = {
  text: set('type text cache_control'),
  image_url: set('type image_url'),
};
const REASONING_DETAILS = {
  'reasoning.text': set('type id format index text signature'),
  'reasoning.summary': set('type id format index summary'),
  'reasoning.encrypted': set('type id format index data'),
};
const COMPLETIONS_TOOL = set('type function cache_control');
const COMPLETIONS_FUNCTION = set('name description parameters strict');
const COMPLETIONS_CALL = set('id type function');
const URL_ONLY = set('url');

const completionsPart: Check = part => {
  if (!isObject(part)) return 'block';
  const fields = listed(COMPLETIONS_PARTS, part.type);
  if (!fields || !onlyHas(part, fields)) return 'block';
  if (part.type !== 'image_url') return undefined;
  const { image_url: image } = part;
  return isObject(image) && onlyHas(image, URL_ONLY) && isInside(image.url) ? undefined : 'source';
};

const completionsMessage: Check = message => {
  if (!isObject(message) || !onlyHas(message, COMPLETIONS_MESSAGE)) return 'message';
  if (typeof message.role !== 'string' || !COMPLETIONS_ROLES.has(message.role)) return 'message';
  const { content } = message;
  // An assistant that only calls tools says nothing.
  if (typeof content !== 'string' && content !== null) {
    const broken = each(content, 'block', completionsPart);
    if (broken) return broken;
  }
  if ('tool_calls' in message) {
    const broken = each(message.tool_calls, 'block', call =>
      isObject(call) && onlyHas(call, COMPLETIONS_CALL) && call.type === 'function'
        ? undefined
        : 'block',
    );
    if (broken) return broken;
  }
  if (!('reasoning_details' in message)) return undefined;
  return each(message.reasoning_details, 'block', detail => {
    const fields = isObject(detail) ? listed(REASONING_DETAILS, detail.type) : undefined;
    return fields && onlyHas(detail as Json, fields) ? undefined : 'block';
  });
};

function brokenCompletions(body: Json): Rule | undefined {
  if ('store' in body && body.store !== false) return 'store';
  return (
    each(body.messages, 'message', completionsMessage) ??
    ('tools' in body
      ? each(body.tools, 'tool', tool =>
          isObject(tool) &&
          onlyHas(tool, COMPLETIONS_TOOL) &&
          tool.type === 'function' &&
          isFunction(tool.function, COMPLETIONS_FUNCTION, 'parameters')
            ? undefined
            : 'tool',
        )
      : undefined)
  );
}

// ----

const FORMATS: Record<
  Format,
  {
    fields: Set<string>;
    broken: (body: Json) => Rule | undefined;
    /** A query the client adds to the path. */
    query?: string;
    /** Request headers sent on. The key is added apart; the rest is dropped. */
    headers: string[];
  }
> = {
  messages: {
    fields: MESSAGES_FIELDS,
    broken: brokenMessages,
    query: '?beta=true',
    headers: ['anthropic-version', 'anthropic-beta', 'user-agent'],
  },
  responses: { fields: RESPONSES_FIELDS, broken: brokenResponses, headers: ['user-agent'] },
  completions: { fields: COMPLETIONS_FIELDS, broken: brokenCompletions, headers: ['user-agent'] },
};

export const requestHeaders = (format: Format) => FORMATS[format].headers;

/** Whether an address is the one path of the provider, with no query but the format's. */
export function isPath(url: string | undefined, path: string, format: Format): boolean {
  const { query } = FORMATS[format];
  return url === path || (query !== undefined && url === path + query);
}

/** The first rule a body breaks, or nothing when all of them hold. */
export function brokenRule(body: unknown, format: Format, model: string): Rule | undefined {
  if (!isObject(body)) return 'json';
  const { fields, broken } = FORMATS[format];
  if (!onlyHas(body, fields)) return 'field';
  if (body.model !== model) return 'model';
  return broken(body);
}
