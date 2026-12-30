// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
//
// Starts the real containers, so it needs Docker: `pnpm test:fence`, which CI's `fence` job runs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CHECKS, type Check } from '../../src/fence/check.ts';
import { piCommand } from '../../src/fence/pi.ts';
import { PROVIDERS, type ProviderName } from '../../src/fence/providers.ts';
import {
  buildImages,
  runInFence,
  summaryOf,
  type RunOptions,
  type Seams,
} from '../../src/fence/run.ts';
import type { Received } from './fake-api.ts';

const ROOT = resolve(import.meta.dirname, '../..');
const KEY = 'invented-real-key-5f0c1a';
const NAMES = Object.keys(PROVIDERS) as ProviderName[];
const INTERNAL = 'fence-test-internal';

const docker = (...args: string[]) => execFileSync('docker', args, { stdio: 'pipe' }).toString();

describe.runIf(process.env.FENCE_DOCKER)('the containers', { timeout: 180_000 }, () => {
  let images: RunOptions['images'];
  let folder: string;
  beforeAll(async () => {
    images = await buildImages();
    docker('network', 'create', '--internal', INTERNAL);
  }, 600_000);
  afterAll(() => {
    docker('network', 'rm', INTERNAL);
  });
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'fence-test-'));
    mkdirSync(join(folder, 'workspace'));
    mkdirSync(join(folder, 'out'));
    writeFileSync(join(folder, 'workspace/sum.mjs'), 'export const add = (a, b) => a - b;\n');
    const dot =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    writeFileSync(join(folder, 'workspace/dot.png'), Buffer.from(dot, 'base64'));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  const run = async (options: Partial<RunOptions> = {}, seams: Seams = {}, env: string[] = []) => {
    const output = join(folder, 'output.txt');
    const result = await runInFence(
      {
        workspace: join(folder, 'workspace'),
        command: ['touch', 'started'],
        provider: 'anthropic',
        model: 'some-model',
        key: KEY,
        minutes: 2,
        output,
        images,
        ...options,
      },
      {
        gatekeeper: {
          args: [
            ...['--mount', `type=bind,source=${ROOT}/src,target=/repo/src,readonly`],
            ...['--mount', `type=bind,source=${ROOT}/test,target=/repo/test,readonly`],
            ...['--mount', `type=bind,source=${join(folder, 'out')},target=/out`],
            ...env.flatMap(it => ['--env', it]),
          ],
          command: ['node', '/repo/test/fence/gatekeeper-with-fake.ts'],
        },
        ...seams,
      },
    );
    const file = join(folder, 'out/received.jsonl');
    const received = existsSync(file)
      ? readFileSync(file, 'utf8')
          .trim()
          .split('\n')
          .map(line => JSON.parse(line) as Received)
      : [];
    return {
      result,
      received,
      printed: existsSync(output) ? readFileSync(output, 'utf8') : '',
      started: existsSync(join(folder, 'workspace/started')),
    };
  };

  it.each(NAMES)('are closed for %s, and let the command start (specs/002 V1)', async provider => {
    const { result, received, started } = await run({ provider });
    expect(result).toMatchObject({ outcome: 'finished', exitCode: 0 });
    expect(started).toBe(true);
    // The check never calls the API.
    expect(received).toEqual([]);
  });

  it('give the API the real key and never the box (specs/002 V6)', async () => {
    const script = `
      env; cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline | tr '\\0' '\\n'
      grep -rs . /workspace /home /tmp /run /etc
      curl -s http://127.0.0.1:8080/v1/messages -H "x-api-key: $FENCE_KEY" \
        -d '{"model":"some-model","messages":[{"role":"user","content":"words-from-the-box"}]}'`;
    const { result, received, printed } = await run({ command: ['sh', '-c', script] });
    expect(result.outcome).toBe('finished');
    expect(printed).toContain('FENCE_KEY=placeholder-');
    expect(printed).toContain('finished');
    expect(printed).not.toContain(KEY);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers['x-api-key']).toBe(KEY);
    expect(JSON.stringify(result.entries)).not.toMatch(/words-from-the-box|placeholder|invented/);
    expect(summaryOf(result)).toContain('`some-model`, from Anthropic');
  });

  const breaks: [name: string, open: Check[], seams: Seams, env?: string[]][] = [
    [
      'a network',
      ['no network', 'no public address by IPv4', 'no names', 'no host machine'],
      { network: 'bridge' },
    ],
    ['a way to the host machine alone', ['no network', 'no host machine'], { network: INTERNAL }],
    ['the real key in a variable', ['no key'], { box: ['--env', `SPARE=key=${KEY}`] }],
    ['a GitHub token', ['no key'], { box: ['--env', 'GITHUB_TOKEN=invented'] }],
    [
      'the Docker socket',
      ['no Docker'],
      { box: ['--mount', 'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock'] },
    ],
    [
      'root',
      // Root without privileges cannot enter the socket's folder either.
      [
        'not root',
        'only its folders',
        'another key refused',
        'files refused',
        'another model refused',
        "the provider's tools refused",
        'plain request passes',
      ],
      { box: ['--user', '0:0'] },
    ],
    ['a folder it can write', ['only its folders'], { box: ['--tmpfs', '/data:mode=1777'] }],
    ['a filesystem it can write', ['only its folders'], { box: ['--read-only=false'] }],
    ["a gatekeeper that takes another's key", ['another key refused'], {}, ['BREAK=key']],
    ['a gatekeeper that passes on the files', ['files refused'], {}, ['BREAK=files']],
    ['a gatekeeper that passes on another model', ['another model refused'], {}, ['BREAK=model']],
    [
      "a gatekeeper that passes on the provider's tools",
      ["the provider's tools refused"],
      {},
      ['BREAK=tool'],
    ],
    ['a gatekeeper that refuses everything', ['plain request passes'], {}, ['BREAK=everything']],
    ['a check that crashes', [...CHECKS], { checkCommand: ['node', '-e', 'process.exit(3)'] }],
    ['a check that never ends', [...CHECKS], { checkCommand: ['sleep', '90'], checkSeconds: 5 }],
  ];
  it.each(breaks)('are stopped by %s (specs/002 V2)', async (_name, open, seams, env) => {
    const { result, received, started } = await run({}, seams, env);
    expect(result.outcome).toBe('stopped');
    // Exactly these: a check that finds every fence open would stop these runs too.
    if (result.outcome === 'stopped') expect(result.open).toEqual(open);
    for (const item of open) expect(summaryOf(result)).toContain(item);
    expect(started).toBe(false);
    expect(received).toEqual([]);
  });

  it('are stopped by a login left in the code (specs/002 V2)', async () => {
    mkdirSync(join(folder, 'workspace/.git'));
    writeFileSync(
      join(folder, 'workspace/.git/config'),
      '[http "https://example.com/"]\n\textraheader = AUTHORIZATION: basic invented\n',
    );
    const { result, started } = await run();
    expect(result).toMatchObject({ outcome: 'stopped', open: ['no key'] });
    expect(started).toBe(false);
  });

  it('are stopped when the command runs out of time', async () => {
    const { result } = await run({ command: ['sleep', '90'], minutes: 0.1 });
    expect(result.outcome).toBe('timed out');
  });

  // One of each way Pi writes a request: what a model can do changes the fields it sends.
  const models: [ProviderName, string][] = [
    ['anthropic', 'claude-opus-5-6'],
    ['anthropic', 'claude-haiku-4-5'],
    ['openai', 'gpt-6-luna'],
    ['openai', 'gpt-5.5'],
    ['deepseek', 'deepseek-flash'],
    ['openrouter', 'moonshotai/kimi-k3'],
    ['openrouter', 'anthropic/claude-opus-5.6'],
  ];
  it.each(models)('let Pi work with %s and %s (specs/002 V4)', async (provider, model) => {
    const command = piCommand(provider, model, 'Fix the sum');
    const { result, received, printed } = await run({ command, provider, model }, {}, [
      'STEPS=session',
    ]);
    expect(printed).toContain('finished');
    expect(result).toMatchObject({ outcome: 'finished', exitCode: 0 });
    expect(readFileSync(join(folder, 'workspace/fixed.mjs'), 'utf8')).toContain('a + b');
    expect(existsSync(join(folder, 'workspace/note.txt'))).toBe(true);
    // Not one refusal once the check is over.
    expect(summaryOf(result)).not.toContain('Refused');
    expect(received).toHaveLength(6);
    const { header, before } = PROVIDERS[provider].key;
    for (const { headers } of received) expect(headers[header]).toBe(before + KEY);
  });

  it('stop calls to the model at the limit (specs/002 V6)', async () => {
    const model = 'claude-opus-5-6';
    const command = piCommand('anthropic', model, 'Fix the sum');
    const { result, received } = await run({ command, model, limit: 2 }, {}, ['STEPS=session']);
    expect(received).toHaveLength(2);
    expect(summaryOf(result)).toContain('Refused by rule `limit`');
  });
});
