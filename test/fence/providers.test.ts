// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGatekeeper } from '../../src/fence/gatekeeper.ts';
import { chosen } from '../../src/fence/providers.ts';
import { runInFence } from '../../src/fence/run.ts';
import { plainRequest } from '../../src/fence/samples.ts';

const main = join(import.meta.dirname, '../../src/fence/gatekeeper-main.ts');

afterEach(() => vi.restoreAllMocks());

describe('each provider (specs/002 V5)', () => {
  // Written out again, so a wrong row in the list is not compared with itself.
  it.each([
    ['anthropic', 'api.anthropic.com', '/v1/messages', { 'x-api-key': 'real' }],
    ['openai', 'api.openai.com', '/v1/responses', { authorization: 'Bearer real' }],
    ['deepseek', 'api.deepseek.com', '/chat/completions', { authorization: 'Bearer real' }],
    ['openrouter', 'openrouter.ai', '/api/v1/chat/completions', { authorization: 'Bearer real' }],
  ])('%s gets its own address, path and key', async (name, host, path, header) => {
    const provider = chosen(name, 'm');
    // Where it would have gone, with nothing sent.
    const call = vi.spyOn(https, 'request').mockImplementation(() => {
      throw new Error('not sent');
    });
    const gatekeeper = createGatekeeper({
      ...{ provider, model: 'm', key: { inBox: 'invented', real: 'real' } },
      ...{ limit: 1, checkSecret: 'check', log: () => undefined },
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => gatekeeper.once('listening', resolve));
    const { port } = gatekeeper.address() as AddressInfo;
    const given = Object.entries(header).map(([key, value]) => [
      key,
      value.replace('real', 'invented'),
    ]);
    const status = await new Promise(resolve => {
      http
        .request(
          { port, host: '127.0.0.1', path, method: 'POST', headers: Object.fromEntries(given) },
          response => resolve(response.resume().statusCode),
        )
        .end(JSON.stringify(plainRequest(provider.format, 'm')));
    });
    gatekeeper.closeAllConnections();
    gatekeeper.close();
    expect(status).toBe(500);
    expect(call).toHaveBeenCalledOnce();
    expect(call.mock.calls[0]?.[0]).toMatchObject({
      ...{ protocol: 'https:', host, port: 443, path, method: 'POST' },
      headers: header,
    });
  });
});

describe('the settings (specs/002 V5)', () => {
  it.each([
    ['a provider that is not on the list', 'teleport', 'm'],
    ['the name of an inherited field', 'constructor', 'm'],
    ['no provider', '', 'm'],
    ['no model', 'anthropic', ''],
    ['a model that searches the web', 'openrouter', 'some/model:online'],
    ['a preset saved in the account', 'openrouter', '@preset/mine'],
  ])('stop the run with %s', async (_name, provider, model) => {
    expect(() => chosen(provider, model)).toThrow();
    await expect(
      runInFence({
        ...{ provider: provider as 'openai', model, key: 'k', minutes: 1, command: ['true'] },
        ...{ workspace: '/nowhere', output: '/nowhere', images: { box: '', gatekeeper: '' } },
      }),
    ).rejects.toThrow(/provider|model/);
    const env = { ...process.env, FENCE_PROVIDER: provider, FENCE_MODEL: model };
    expect(spawnSync(process.execPath, [main], { env }).status).not.toBe(0);
  });
});
