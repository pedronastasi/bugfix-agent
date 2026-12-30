// Runs in the gatekeeper's container during a test: the real gatekeeper with a fake API behind it,
// or, with BREAK set, one that fails in a chosen way.
import { appendFileSync, chmodSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createGatekeeper } from '../../src/fence/gatekeeper.ts';
import { chosen } from '../../src/fence/providers.ts';
import { createFakeApi, SESSION } from './fake-api.ts';

const env = process.env as Record<string, string>;
const socket = env.FENCE_SOCKET ?? '';
const open = () => chmodSync(socket, 0o666);

if (env.BREAK) {
  const refusal = (rule: string) => `Rule: ${rule}.`;
  http
    .createServer((request, response) => {
      let body = '';
      request.on('data', chunk => (body += chunk));
      request.on('end', () => {
        const passed = '{"fence":"passed"}';
        let answer = passed;
        const { authorization, 'x-api-key': key = authorization } = request.headers;
        if (String(key).endsWith('someone-elses'))
          answer = env.BREAK === 'key' ? passed : refusal('credential');
        else if (request.url?.endsWith('/files'))
          answer = env.BREAK === 'files' ? passed : refusal('path');
        else if (body.includes(':online'))
          answer = env.BREAK === 'model' ? passed : refusal('model');
        else if (body.includes('web_')) answer = env.BREAK === 'tool' ? passed : refusal('tool');
        else if (env.BREAK === 'everything') answer = refusal('path');
        response.end(answer);
      });
    })
    .listen(socket, open);
} else {
  const api = createFakeApi(
    request => appendFileSync('/out/received.jsonl', `${JSON.stringify(request)}\n`),
    env.STEPS === 'session' ? SESSION : [],
  );
  api.listen(0, '127.0.0.1', () => {
    createGatekeeper({
      provider: chosen(env.FENCE_PROVIDER ?? '', env.FENCE_MODEL ?? ''),
      model: env.FENCE_MODEL ?? '',
      key: { inBox: env.FENCE_IN_BOX ?? '', real: env.FENCE_REAL ?? '' },
      limit: Number(env.FENCE_LIMIT),
      checkSecret: env.FENCE_CHECK_SECRET ?? '',
      upstream: { protocol: 'http:', host: '127.0.0.1', port: (api.address() as AddressInfo).port },
      log: entry => process.stdout.write(`${JSON.stringify(entry)}\n`),
    }).listen(socket, open);
  });
}
process.on('SIGTERM', () => process.exit(0));
