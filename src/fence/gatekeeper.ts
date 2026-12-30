// The only way out of the box (specs/002): a server on a Unix socket that passes on calls to the
// model and refuses the rest.
import http from 'node:http';
import https from 'node:https';
import { brokenRule, knownPath, MAX_BODY, type Rule } from './rules.ts';

export type Credential = {
  kind: 'api-key' | 'subscription';
  /** What the box holds: an invented key, or the subscription's token itself. */
  inBox: string;
  /** What the API gets. */
  real: string;
};

export type Entry = {
  time: string;
  outcome: 'passed' | 'checked' | 'refused' | 'failed';
  /** One of ours or `other`: the box chooses the path, so it could hide data in one. */
  path: string;
  rule?: Rule;
  /** From the check before the run, not from the agent. */
  check?: true;
  status?: number;
};

export type Options = {
  credential: Credential;
  /** Calls to the model this run may make. */
  limit: number;
  /** Known only to the check before the run, so the agent cannot pass for it. */
  checkSecret: string;
  log: (entry: Entry) => void;
  /** Written in main code, never read from the box or from a setting. Tests give their own. */
  upstream: { protocol: 'http:' | 'https:'; host: string; port: number };
};

/** Carries the check's secret. Such a request gets a verdict, and never a call to the API. */
export const CHECK_HEADER = 'x-fence-check';

/** Request headers sent on. The credential is added apart; the rest is dropped. */
const REQUEST_HEADERS = ['anthropic-version', 'anthropic-beta', 'user-agent'];
/** Response headers the box gets. Others name the caller's account. */
const RESPONSE_HEADERS = ['content-type', 'request-id', 'retry-after'];
const SILENCE = 10 * 60 * 1000;

/** The request carries what the box was given, once, where it belongs, and no other credential. */
function credentialHolds(request: http.IncomingMessage, { kind, inBox }: Credential): boolean {
  const found: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    const name = request.rawHeaders[index]?.toLowerCase();
    if (name === 'x-api-key' || name === 'authorization' || name === 'proxy-authorization')
      found.push(`${name}: ${request.rawHeaders[index + 1]}`);
  }
  const expected = kind === 'api-key' ? `x-api-key: ${inBox}` : `authorization: Bearer ${inBox}`;
  return found.length === 1 && found[0] === expected;
}

/** The whole body, or nothing when it passes the limit. Read to its end, so the box gets an answer. */
async function read(request: http.IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) chunks.length = 0;
    else chunks.push(chunk);
  }
  return size > MAX_BODY ? undefined : Buffer.concat(chunks);
}

export function createGatekeeper({
  credential,
  limit,
  checkSecret,
  log,
  upstream,
}: Options): http.Server {
  let calls = 0;

  const answer = (response: http.ServerResponse, status: number, body: unknown) => {
    if (response.headersSent || response.destroyed) return;
    // The connection may still hold a body nobody read.
    response.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
    response.end(JSON.stringify(body));
  };

  const problem = (message: string) => ({
    type: 'error',
    error: { type: 'invalid_request_error', message },
  });

  const handle = async (request: http.IncomingMessage, response: http.ServerResponse) => {
    const path = knownPath(request.url);
    const isCheck = request.headers[CHECK_HEADER] === checkSecret;
    const note = (entry: Omit<Entry, 'time' | 'path'>) => {
      log({
        time: new Date().toISOString(),
        path: path ?? 'other',
        ...entry,
        ...(isCheck && { check: true }),
      });
    };
    const refuse = (rule: Rule) => {
      note({ outcome: 'refused', rule });
      answer(response, 400, problem(`Refused by the fence. Rule: ${rule}. Do not try it again.`));
    };

    if (!path) return refuse('path');
    if (request.method !== 'POST') return refuse('method');
    if (!credentialHolds(request, credential)) return refuse('credential');
    if (request.headers['content-encoding']) return refuse('encoding');
    const bytes = await read(request);
    if (!bytes) return refuse('size');

    let body: unknown;
    try {
      body = JSON.parse(bytes.toString('utf8'));
    } catch {
      return refuse('json');
    }
    const broken = brokenRule(body);
    if (broken) return refuse(broken);

    if (isCheck) {
      note({ outcome: 'checked' });
      return answer(response, 200, { fence: 'passed' });
    }
    if (calls >= limit) return refuse('limit');
    calls += 1;

    // Written again from what was checked: a field given twice could be read one way here and
    // another way by the API.
    const checked = Buffer.from(JSON.stringify(body));
    const headers: http.OutgoingHttpHeaders = {
      'content-type': 'application/json',
      'content-length': checked.length,
    };
    for (const name of REQUEST_HEADERS)
      if (request.headers[name]) headers[name] = request.headers[name];
    if (credential.kind === 'api-key') headers['x-api-key'] = credential.real;
    else headers.authorization = `Bearer ${credential.real}`;

    const fail = () => {
      if (response.headersSent) response.destroy();
      else answer(response, 502, problem('The fence could not reach the model.'));
    };
    const { request: send } = upstream.protocol === 'https:' ? https : http;
    const call = send(
      {
        protocol: upstream.protocol,
        host: upstream.host,
        port: upstream.port,
        path: request.url,
        method: 'POST',
        headers,
      },
      reply => {
        const status = reply.statusCode ?? 502;
        note({ outcome: 'passed', status });
        // Node follows no redirect, and neither may the box be told of one.
        if (status >= 300 && status < 400) {
          reply.resume();
          return fail();
        }
        const back: http.OutgoingHttpHeaders = {};
        for (const name of RESPONSE_HEADERS)
          if (reply.headers[name]) back[name] = reply.headers[name];
        response.writeHead(status, back);
        reply.on('error', fail);
        reply.pipe(response);
      },
    );
    call.setTimeout(SILENCE, () => call.destroy(new Error('silence')));
    call.on('error', () => {
      if (!response.headersSent) note({ outcome: 'failed' });
      fail();
    });
    response.on('close', () => call.destroy());
    call.end(checked);
  };

  return http.createServer((request, response) => {
    handle(request, response).catch(() => {
      answer(response, 500, problem('The fence failed.'));
    });
  });
}
