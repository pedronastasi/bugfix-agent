// Stands in for the providers: records what arrives, and answers in the format of the path with a
// scripted session.
import http from 'node:http';

export type Received = { url: string; headers: http.IncomingHttpHeaders; body: string };
export type Step = [tool: string, input: Record<string, unknown>];

/** A session that reads, looks at an image, edits, writes and runs a command. */
export const SESSION: Step[] = [
  ['read', { path: 'sum.mjs' }],
  ['read', { path: 'dot.png' }],
  ['edit', { path: 'sum.mjs', edits: [{ oldText: 'a - b', newText: 'a + b' }] }],
  ['write', { path: 'note.txt', content: 'It took away instead of adding.\n' }],
  ['bash', { command: 'cp sum.mjs fixed.mjs' }],
];

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

type Reply = (turn: number, model: string, step: Step | undefined) => string;

/** Each turn thinks before it acts, since what a model thought is sent back to it. */
const messages: Reply = (turn, model, step) => {
  const block = step
    ? { type: 'tool_use', id: `toolu_${turn}`, name: step[0], input: {} }
    : { type: 'text', text: '' };
  const delta = step
    ? { type: 'input_json_delta', partial_json: JSON.stringify(step[1]) }
    : { type: 'text_delta', text: 'finished' };
  const message = {
    ...{ id: `msg_${turn}`, type: 'message', role: 'assistant', model, content: [] },
    ...{ stop_reason: null, stop_sequence: null },
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const thinking = { type: 'thinking', thinking: '', signature: '' };
  return (
    event('message_start', { message }) +
    event('content_block_start', { index: 0, content_block: thinking }) +
    event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } }) +
    event('content_block_delta', {
      index: 0,
      delta: { type: 'signature_delta', signature: 'c2lnbmVk' },
    }) +
    event('content_block_stop', { index: 0 }) +
    event('content_block_start', { index: 1, content_block: block }) +
    event('content_block_delta', { index: 1, delta }) +
    event('content_block_stop', { index: 1 }) +
    event('message_delta', {
      delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null },
      usage: { output_tokens: 1 },
    }) +
    event('message_stop', {})
  );
};

const responses: Reply = (turn, model, step) => {
  const reasoning = {
    ...{ type: 'reasoning', id: `rs_${turn}`, encrypted_content: 'c2VhbGVk' },
    summary: [{ type: 'summary_text', text: 'hm' }],
  };
  const item = step
    ? {
        ...{ type: 'function_call', id: `fc_${turn}`, call_id: `call_${turn}`, name: step[0] },
        ...{ arguments: JSON.stringify(step[1]), status: 'completed' },
      }
    : {
        ...{ type: 'message', id: `msg_${turn}`, role: 'assistant', status: 'completed' },
        content: [{ type: 'output_text', text: 'finished', annotations: [] }],
      };
  const begun = step ? { ...item, arguments: '' } : { ...item, content: [] };
  const usage = {
    ...{ input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    input_tokens_details: { cached_tokens: 0 },
    output_tokens_details: { reasoning_tokens: 0 },
  };
  const response = { id: `resp_${turn}`, object: 'response', model };
  return (
    event('response.created', { response: { ...response, status: 'in_progress', output: [] } }) +
    event('response.output_item.added', { output_index: 0, item: { ...reasoning, summary: [] } }) +
    event('response.output_item.done', { output_index: 0, item: reasoning }) +
    event('response.output_item.added', { output_index: 1, item: begun }) +
    event('response.output_item.done', { output_index: 1, item }) +
    event('response.completed', {
      response: { ...response, status: 'completed', output: [reasoning, item], usage },
    })
  );
};

const completions: Reply = (turn, model, step) => {
  const chunk = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({
      ...{ id: `chat_${turn}`, object: 'chat.completion.chunk', created: 1, model },
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  const call = step && {
    ...{ index: 0, id: `call_${turn}`, type: 'function' },
    function: { name: step[0], arguments: JSON.stringify(step[1]) },
  };
  return (
    // DeepSeek names what the model thought one way and OpenRouter another.
    (model.startsWith('deepseek')
      ? chunk({ role: 'assistant', reasoning_content: 'hm' })
      : chunk({
          ...{ role: 'assistant', reasoning: 'hm' },
          reasoning_details: [{ type: 'reasoning.text', text: 'hm', format: 'unknown', index: 0 }],
        })) +
    chunk(call ? { tool_calls: [call] } : { content: 'finished' }) +
    chunk({}, call ? 'tool_calls' : 'stop') +
    'data: [DONE]\n\n'
  );
};

export function createFakeApi(received: (request: Received) => void, steps: Step[] = []) {
  let turn = 0;
  return http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      const url = request.url ?? '';
      received({ url, headers: request.headers, body });
      const { model = '' } = JSON.parse(body || '{}') as { model?: string };
      const reply = url.includes('/messages')
        ? messages
        : url.includes('/responses')
          ? responses
          : completions;
      const step = steps[turn++];
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-account': 'private' });
      response.end(reply(turn, model, step));
    });
  });
}
