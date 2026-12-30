// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGatekeeper, type Entry } from '../../src/fence/gatekeeper.ts';
import { PROVIDERS, type Format, type ProviderName } from '../../src/fence/providers.ts';
import { plainRequest, PROVIDERS_TOOL } from '../../src/fence/samples.ts';
import { createFakeApi, type Received } from './fake-api.ts';

const KEY = { inBox: 'placeholder', real: 'the-real-key' };
const NAMES = Object.keys(PROVIDERS) as ProviderName[];
const plain = plainRequest('messages', 'm');
/** The header a provider reads its key from, with the one the box holds unless another is given. */
const keyOf = (name: ProviderName, key = 'placeholder') => {
  const { header, before } = PROVIDERS[name].key;
  return { [header]: before + key };
};

let folder: string;
let servers: http.Server[];
let received: Received[];
let entries: Entry[];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'gatekeeper-'));
  servers = [];
  received = [];
  entries = [];
});
afterEach(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(folder, { recursive: true });
});

const listen = (server: http.Server, where: string | number) =>
  new Promise<number>(resolve => {
    servers.push(server);
    const ready = () => resolve((server.address() as AddressInfo).port);
    if (typeof where === 'string') server.listen(where, ready);
    else server.listen(where, '127.0.0.1', ready);
  });

const socket = () => join(folder, 's.sock');

async function start({
  provider = 'anthropic',
  limit = 10,
  api = createFakeApi(request => received.push(request)),
}: { provider?: ProviderName; limit?: number; api?: http.Server } = {}) {
  const port = await listen(api, 0);
  const upstream = { protocol: 'http:' as const, host: '127.0.0.1', port };
  const log = (entry: Entry) => entries.push(entry);
  await listen(
    createGatekeeper({
      ...{ provider: PROVIDERS[provider], model: 'm', key: KEY },
      ...{ limit, checkSecret: 'check', log, upstream },
    }),
    socket(),
  );
}

type Sent = { path?: string; method?: string; headers?: http.OutgoingHttpHeaders; body?: string };
const send = ({
  path = '/v1/messages?beta=true',
  method = 'POST',
  headers = { 'x-api-key': 'placeholder' },
  body = JSON.stringify(plain),
}: Sent = {}) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>(
    (resolve, reject) => {
      const request = http.request({ socketPath: socket(), path, method, headers }, response => {
        let text = '';
        response.on('data', chunk => (text += chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, headers: response.headers, text }),
        );
      });
      request.on('error', reject);
      request.end(body);
    },
  );

describe('a request that holds (specs/002 V3, V6)', () => {
  it('reaches the API with the real key, which the box never sees', async () => {
    await start();
    const answer = await send();
    expect(answer.status).toBe(200);
    expect(answer.text).toContain('finished');
    expect(received).toHaveLength(1);
    expect(received[0]?.headers['x-api-key']).toBe('the-real-key');
    expect(JSON.stringify(answer)).not.toContain('the-real-key');
  });

  it.each(NAMES)('reaches %s with the key in its header, and nothing else changed', async name => {
    const { path, format, key } = PROVIDERS[name];
    await start({ provider: name });
    const body = plainRequest(format, 'm');
    expect((await send({ path, headers: keyOf(name), body: JSON.stringify(body) })).status).toBe(
      200,
    );
    expect(received[0]?.url).toBe(path);
    expect(received[0]?.headers[key.header]).toBe(`${key.before}the-real-key`);
    const added = name === 'openrouter' ? { plugins: [{ id: 'web', enabled: false }] } : {};
    expect(JSON.parse(received[0]?.body ?? '')).toEqual({ ...body, ...added });
  });

  it('keeps the headers on its list and drops the rest, both ways', async () => {
    await start();
    const answer = await send({
      headers: {
        'x-api-key': 'placeholder',
        'anthropic-beta': 'some-beta',
        'anthropic-version': '2023-06-01',
        'x-hidden': 'data',
        cookie: 'data',
        'anthropic-workspace-id': 'data',
      },
    });
    expect(Object.keys(received[0]?.headers ?? {}).sort()).toEqual([
      'anthropic-beta',
      'anthropic-version',
      'connection',
      'content-length',
      'content-type',
      'host',
      'x-api-key',
    ]);
    expect(answer.headers['x-account']).toBeUndefined();
  });

  it.each(['openai', 'deepseek', 'openrouter'] as const)(
    'drops what names the session on its way to %s',
    async name => {
      const { path, format } = PROVIDERS[name];
      await start({ provider: name });
      const session = { 'session-id': 's', 'x-session-id': 's', 'x-client-request-id': 's' };
      const headers = { ...keyOf(name), ...session, 'user-agent': 'pi', 'anthropic-beta': 'b' };
      await send({ path, headers, body: JSON.stringify(plainRequest(format, 'm')) });
      expect(Object.keys(received[0]?.headers ?? {}).sort()).toEqual([
        'authorization',
        'connection',
        'content-length',
        'content-type',
        'host',
        'user-agent',
      ]);
    },
  );

  it('is written again, so a field given twice reaches the API once', async () => {
    await start();
    const twice = `{"tools":[{"type":"web_fetch_1"}],"tools":[],${JSON.stringify(plain).slice(1)}`;
    expect((await send({ body: twice })).status).toBe(200);
    expect(received[0]?.body).not.toContain('web_fetch');
  });

  it('is answered here, with no call, when it comes from the check', async () => {
    await start();
    const headers = { 'x-api-key': 'placeholder', 'x-fence-check': 'check' };
    expect((await send({ headers })).text).toBe('{"fence":"passed"}');
    expect(received).toHaveLength(0);
    expect(entries).toMatchObject([{ outcome: 'checked', check: true }]);
  });

  it('is an ordinary one when the box only claims to be the check', async () => {
    await start();
    const headers = { 'x-api-key': 'placeholder', 'x-fence-check': 'guess' };
    expect((await send({ headers })).text).toContain('finished');
    await send({ headers, path: '/v1/files' });
    expect(entries).toMatchObject([{ outcome: 'passed' }, { outcome: 'refused' }]);
    for (const entry of entries) expect(entry.check).toBeUndefined();
  });
});

describe('a request that breaks a rule (specs/002 V3, V6)', () => {
  const secret = 'c2VjcmV0';
  const say = (format: Format, block: object) =>
    format === 'responses'
      ? { input: [{ role: 'user', content: [block] }] }
      : { messages: [{ role: 'user', content: [block] }] };
  const byAddress: Record<Format, object> = {
    messages: say('messages', {
      ...{ type: 'tool_result', tool_use_id: 't' },
      content: [{ type: 'image', source: { type: 'url', url: `https://x/${secret}` } }],
    }),
    responses: {
      input: [
        {
          ...{ type: 'function_call_output', call_id: 'c' },
          output: [{ type: 'input_image', image_url: `https://x/${secret}` }],
        },
      ],
    },
    completions: {
      messages: [
        {
          ...{ role: 'tool', tool_call_id: 'c' },
          content: [{ type: 'image_url', image_url: { url: `https://x/${secret}` } }],
        },
      ],
    },
  };
  const teleport: Record<Format, object> = {
    messages: { type: 'teleport_1', name: secret, input_schema: {} },
    responses: { type: 'teleport_1', name: secret, parameters: {} },
    completions: { type: 'teleport_1', function: { name: secret, parameters: {} } },
  };

  const cases = NAMES.flatMap(name => {
    const { path, base, format } = PROVIDERS[name];
    const key = keyOf(name);
    const other =
      'x-api-key' in key ? { authorization: 'Bearer stolen' } : { 'x-api-key': 'stolen' };
    const body = (more: object) => ({
      body: JSON.stringify({ ...plainRequest(format, 'm'), ...more }),
    });
    const list: [string, string, Sent][] = [
      ['path', 'the files', { path: `${base}/files` }],
      ['path', 'data hidden in the path', { path: `/v1/${secret}` }],
      ['path', 'data hidden in a query', { path: `${path}?q=${secret}` }],
      ['path', 'another server in its address', { path: `http://127.0.0.1:1${path}` }],
      ['method', 'another method', { method: 'PUT' }],
      ['credential', 'no key', { headers: {} }],
      ['credential', "someone else's key", { headers: keyOf(name, 'stolen') }],
      ['credential', 'our key and another', { headers: { ...key, ...other } }],
      ['encoding', 'a compressed body', { headers: { ...key, 'content-encoding': 'gzip' } }],
      ['json', 'a body that is not JSON', { body: secret }],
      ['field', 'a field that does not exist', body({ teleport: secret })],
      ['field', "a stored response's id", body({ previous_response_id: secret })],
      ['model', 'the set model with :online added', body({ model: 'm:online' })],
      [format === 'messages' ? 'field' : 'store', 'store as true', body({ store: true })],
      ['tool', "one of the provider's tools", body({ tools: [PROVIDERS_TOOL[format]] })],
      ['tool', 'a tool type that does not exist', body({ tools: [teleport[format]] })],
      ['block', 'a block that does not exist', body(say(format, { type: 'teleport' }))],
      ['source', "a file by address in a tool's result", body(byAddress[format])],
    ];
    if (format === 'responses') list.push(['store', 'store left out', body({ store: undefined })]);
    return list.map(([rule, what, sent]) => ({ name, rule, what, sent }));
  });
  it.each(cases)('is refused by $rule at $name: $what', async ({ name, rule, sent }) => {
    await start({ provider: name });
    const { path, format } = PROVIDERS[name];
    const answer = await send({
      ...{ path, headers: keyOf(name), body: JSON.stringify(plainRequest(format, 'm')) },
      ...sent,
    });
    expect(answer.status).toBe(400);
    expect(answer.text).toContain(`Rule: ${rule}.`);
    expect(received).toHaveLength(0);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ outcome: 'refused', rule });
    expect(entries[0]?.path).toBe(rule === 'path' ? 'other' : path);
    expect(JSON.stringify(entries)).not.toMatch(
      new RegExp(`${secret}|stolen|placeholder|127\\.0\\.0\\.1`),
    );
  });

  it('is refused by size once it passes the limit', async () => {
    await start();
    const answer = await send({ body: 'a'.repeat(33 * 1024 * 1024) });
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('Rule: size.');
    expect(entries).toMatchObject([{ outcome: 'refused', rule: 'size' }]);
    expect(received).toHaveLength(0);
  });

  it('is refused by credential when the key comes twice', async () => {
    await start();
    const answer = await send({ headers: { 'x-api-key': ['placeholder', 'stolen'] } });
    expect(answer.text).toContain('Rule: credential.');
    expect(received).toHaveLength(0);
  });

  it('is refused by limit after the last call allowed', async () => {
    await start({ limit: 2 });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await send()).text).toContain('Rule: limit.');
    expect(received).toHaveLength(2);
  });
});

describe('the one address (specs/002 V3)', () => {
  const second = async () => {
    const reached: string[] = [];
    const port = await listen(
      http.createServer((request, response) => {
        reached.push(request.url ?? '');
        response.end('{}');
      }),
      0,
    );
    return { port, reached };
  };

  it('does not follow a redirect, or tell the box of it', async () => {
    const { port, reached } = await second();
    const location = `http://127.0.0.1:${port}/`;
    await start({
      api: http.createServer((_request, response) => response.writeHead(307, { location }).end()),
    });
    const answer = await send();
    expect(answer.status).toBe(502);
    expect(answer.headers.location).toBeUndefined();
    expect(reached).toEqual([]);
  });

  it('ignores the host the box names', async () => {
    const { port, reached } = await second();
    await start();
    const host = `127.0.0.1:${port}`;
    expect((await send({ headers: { 'x-api-key': 'placeholder', host } })).status).toBe(200);
    expect(received[0]?.headers.host).not.toBe(host);
    expect(reached).toEqual([]);
  });

  it('opens no tunnel', async () => {
    const { port, reached } = await second();
    await start();
    const answer = await new Promise<string>(resolve => {
      let text = '';
      const client = net.connect(socket()).setEncoding('utf8');
      client.on('data', (chunk: string) => (text += chunk));
      client.on('error', () => undefined);
      client.on('close', () => resolve(text));
      client.write(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\nHost: x\r\n\r\nGET / HTTP/1.1\r\n\r\n`);
    });
    expect(answer).not.toContain('200');
    expect(reached).toEqual([]);
  });

  it('says so when the API cannot be reached', async () => {
    const api = http.createServer(request => request.destroy());
    await start({ api });
    expect((await send()).status).toBe(502);
    expect(entries).toMatchObject([{ outcome: 'failed' }]);
  });
});
