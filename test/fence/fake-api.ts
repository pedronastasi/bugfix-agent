// Stands in for the API: records what arrives, and answers with a scripted session.
import http from 'node:http';

export type Received = { url: string; headers: http.IncomingHttpHeaders; body: string };
export type Step = [tool: string, input: Record<string, unknown>];

/** A session that reads, looks at an image, edits, loads a tool and runs a command. */
export const SESSION: Step[] = [
  ['Read', { file_path: '/workspace/sum.mjs' }],
  ['Read', { file_path: '/workspace/dot.png' }],
  ['Edit', { file_path: '/workspace/sum.mjs', old_string: 'a - b', new_string: 'a + b' }],
  ['ToolSearch', { query: 'select:TaskCreate', max_results: 1 }],
  ['Bash', { command: 'cp sum.mjs fixed.mjs', description: 'Copy the file' }],
];

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

export function createFakeApi(received: (request: Received) => void, steps: Step[] = []) {
  let next = 0;
  return http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      received({ url: request.url ?? '', headers: request.headers, body });
      const { model, tools } = JSON.parse(body || '{}') as { model?: string; tools?: unknown[] };
      const step = tools?.length ? steps[next++] : undefined;
      const block = step
        ? { type: 'tool_use', id: `toolu_${next}`, name: step[0], input: {} }
        : { type: 'text', text: '' };
      const delta = step
        ? { type: 'input_json_delta', partial_json: JSON.stringify(step[1]) }
        : { type: 'text_delta', text: 'finished' };
      const message = {
        ...{ id: `msg_${next}`, type: 'message', role: 'assistant', model, content: [] },
        ...{ stop_reason: null, stop_sequence: null },
        usage: { input_tokens: 1, output_tokens: 1 },
      };
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-account': 'private' });
      response.end(
        event('message_start', { message }) +
          event('content_block_start', { index: 0, content_block: block }) +
          event('content_block_delta', { index: 0, delta }) +
          event('content_block_stop', { index: 0 }) +
          event('message_delta', {
            delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null },
            usage: { output_tokens: 1 },
          }) +
          event('message_stop', {}),
      );
    });
  });
}
