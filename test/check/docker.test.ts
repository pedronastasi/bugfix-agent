// Spec: specs/003-a-fix-is-proved-by-three-runs-of-the-tests.md § Verification
//
// Starts the real containers, so it needs Docker: `pnpm test:check`, which CI's `proof` job runs.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildImage } from '../../src/check/docker.ts';
import { PROBES, type Probe } from '../../src/check/probe.ts';
import {
  prove,
  type ProveOptions,
  type Reason,
  type Seams,
  type Step,
} from '../../src/check/prove.ts';
import { makePatch, write, type Files } from './project.ts';

const test = (name: string, body: string) =>
  `import assert from 'node:assert';\nimport { test } from 'node:test';\n` +
  `import { add } from '../src/sum.mjs';\ntest('${name}', async () => {\n${body}\n});\n`;

const BASE: Files = {
  'src/sum.mjs': 'export const add = (a, b) => a - b;\n',
  'test/zero.test.mjs': test('adds nothing', 'assert.equal(add(2, 0), 2);'),
};
const FIX = { 'src/sum.mjs': 'export const add = (a, b) => a + b;\n' };
const SHOWS = { 'test/sum.test.mjs': test('adds two numbers', 'assert.equal(add(2, 3), 5);') };

describe.runIf(process.env.CHECK_DOCKER)('the containers', { timeout: 180_000 }, () => {
  let image: string;
  let root: string;
  beforeAll(async () => {
    process.env.INVENTED_JOB_SECRET = 'invented';
    root = mkdtempSync(join(tmpdir(), 'check-test-'));
    image = await buildImage();
  }, 600_000);
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const run = (
    base: Files,
    change: Record<string, string | null>,
    options: Partial<ProveOptions> = {},
    seams: Seams = {},
  ) => {
    const folder = mkdtempSync(join(root, 'case-'));
    write(join(folder, 'base'), base);
    const patch = join(folder, 'change.patch');
    writeFileSync(patch, makePatch(base, change));
    return prove(
      {
        base: join(folder, 'base'),
        patch,
        install: 'true',
        test: 'node --test "test/**/*.test.mjs"',
        testFiles: ['test/**'],
        minutes: 2,
        image,
        ...options,
      },
      seams,
    );
  };

  it.concurrent('prove a true fix, and quote how it failed without it (specs/003 V1)', async () => {
    const proof = await run(BASE, { ...FIX, ...SHOWS });
    expect(proof).toMatchObject({
      proved: true,
      failure: { code: 1 },
      editedTests: [],
      deletedTests: [],
    });
    expect(proof.failure?.printed).toContain('adds two numbers');
  });

  it.concurrent('name the existing tests a fix edits and deletes (specs/003 V6)', async () => {
    const base = { ...BASE, 'test/old.test.mjs': test('is old', '') };
    const change = {
      ...FIX,
      'test/zero.test.mjs': SHOWS['test/sum.test.mjs'],
      'test/old.test.mjs': null,
    };
    expect(await run(base, change)).toMatchObject({
      proved: true,
      editedTests: ['test/zero.test.mjs'],
      deletedTests: ['test/old.test.mjs'],
    });
  });

  // The installed package manager and its store must still be there without a network.
  it.concurrent('prove a fix in a project with dependencies (specs/003 V1)', async () => {
    const base = {
      ...BASE,
      'package.json': JSON.stringify({
        name: 'invented',
        private: true,
        type: 'module',
        packageManager: 'pnpm@12.31.0',
        scripts: { test: 'node --test "test/**/*.test.mjs"' },
        dependencies: { 'is-number': '7.0.0' },
      }),
      'test/number.test.mjs': test(
        'has its dependency',
        "assert((await import('is-number')).default(add(1, 0)));",
      ),
    };
    const proof = await run(
      base,
      { ...FIX, ...SHOWS },
      { install: 'pnpm install --no-frozen-lockfile', test: 'pnpm test' },
    );
    expect(proof).toMatchObject({ proved: true });
  });

  const refused: [
    name: string,
    reason: Reason,
    step: Step,
    base: Files,
    change: Record<string, string | null>,
    options?: Partial<ProveOptions>,
  ][] = [
    [
      'whose tests pass without the fix',
      'the tests pass without the fix',
      'only the tests',
      BASE,
      { ...FIX, 'test/sum.test.mjs': test('shows nothing', 'assert.equal(add(3, 0), 3);') },
    ],
    [
      'whose tests fail with the fix',
      'the tests fail with the fix',
      'the whole change',
      BASE,
      { 'src/sum.mjs': 'export const add = (a, b) => a * b;\n', ...SHOWS },
    ],
    ['with no test', 'the change has no test', 'reading the change', BASE, FIX],
    ['with only tests', 'the change has only tests', 'reading the change', BASE, SHOWS],
    [
      'to a suite that already failed',
      'the tests already failed',
      'as it is',
      { ...BASE, 'test/broken.test.mjs': test('is broken', 'assert.fail();') },
      { ...FIX, ...SHOWS },
    ],
    [
      'to a project that does not install',
      'the installation failed',
      'the installation',
      BASE,
      { ...FIX, ...SHOWS },
      { install: 'exit 1' },
    ],
  ];
  it.concurrent.each(refused)(
    'refuse a change %s (specs/003 V1)',
    async (_name, reason, step, base, change, options) => {
      expect(await run(base, change, options)).toMatchObject({ proved: false, reason, step });
    },
  );

  it.concurrent('hold the tests, and keep the runs apart (specs/003 V2)', async () => {
    const body = `
      const { chmodSync, existsSync, mkdirSync, writeFileSync } = await import('node:fs');
      const { lookup } = await import('node:dns/promises');
      const net = await import('node:net');
      await assert.rejects(lookup('example.com'));
      for (const host of ['1.1.1.1', '172.17.0.1', '169.254.169.254'])
        await assert.rejects(new Promise((resolve, reject) => {
          const socket = net.connect({ host, port: 80, timeout: 3000 }, resolve);
          socket.on('error', reject);
          socket.on('timeout', () => resolve('silence proves nothing'));
        }), { code: 'ENETUNREACH' });
      assert.equal(process.env.INVENTED_JOB_SECRET, undefined);
      for (const place of ['/', '/etc', '/check', '/usr', '/var/tmp'])
        assert.throws(() => writeFileSync(place + '/file', ''));
      assert(!existsSync('.git'));
      assert(!existsSync('/change.patch'));
      assert(existsSync('installed'));
      for (const left of ['left', process.env.HOME + '/left', '/tmp/left']) {
        assert(!existsSync(left));
        writeFileSync(left, '');
      }
      // Nobody can delete what is in it, and the answer must still arrive.
      mkdirSync('locked/inside', { recursive: true });
      chmodSync('locked', 0);`;
    const base = { ...BASE, '.git/config': 'invented', 'test/held.test.mjs': test('held', body) };
    const folder = mkdtempSync(join(root, 'held-'));
    const patch = join(folder, 'change.patch');
    writeFileSync(patch, makePatch(BASE, { ...FIX, ...SHOWS }));
    write(join(folder, 'base'), base);
    const proof = await run(
      BASE,
      {},
      {
        base: join(folder, 'base'),
        patch,
        // The installation has a network, and nothing of the change.
        install:
          'test ! -e .git && test ! -e /change.patch && test ! -e test/sum.test.mjs && ' +
          `node -e "require('node:dns').lookup('example.com', error => process.exit(error ? 1 : 0))" && ` +
          'test -z "$INVENTED_JOB_SECRET" && touch installed',
      },
    );
    expect(proof).toMatchObject({ proved: true });
    // Only the new test failed in the second run.
    expect(proof.failure?.printed).toMatch(/fail 1\b/);
  });

  const breaks: [name: string, open: Probe[], seams: Seams][] = [
    ['a network', ['no network'], { network: 'bridge' }],
    ['a credential in a variable', ['no variable of the job'], { box: ['--env', 'TOKEN=made-up'] }],
    ['root', ['not root'], { box: ['--user', '0:0'] }],
    [
      'the Docker socket',
      ['no Docker'],
      { box: ['--mount', 'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock'] },
    ],
    ['a filesystem it can write', ['a read-only filesystem'], { box: ['--read-only=false'] }],
    ['a probe that crashes', [...PROBES], { probe: ['node', '-e', 'process.exit(3)'] }],
  ];
  it.concurrent.each(breaks)('are stopped by %s (specs/003 V3)', async (_name, open, seams) => {
    const proof = await run(BASE, { ...FIX, ...SHOWS }, {}, seams);
    // Exactly these: a probe that finds everything open would stop these runs too.
    expect(proof).toMatchObject({ proved: false, reason: 'the container is not closed', open });
  });

  it.concurrent.each([
    ['passes its time', 'await new Promise(resolve => setTimeout(resolve, 90_000));', 0.2],
    ['is killed', "process.kill(process.ppid, 'SIGKILL');", 2],
  ])('prove nothing when the second run %s (specs/003 V4)', async (_name, body, minutes) => {
    const change = { ...FIX, 'test/sum.test.mjs': test('ends badly', body) };
    expect(await run(BASE, change, { minutes })).toMatchObject({
      proved: false,
      reason: 'a run did not finish',
      step: 'only the tests',
    });
  });

  it.concurrent('prove nothing with a command that does not exist (specs/003 V4)', async () => {
    const proof = await run(BASE, { ...FIX, ...SHOWS }, { test: 'no-such-command' });
    expect(proof).toMatchObject({
      proved: false,
      reason: 'a run did not finish',
      step: 'as it is',
      failure: { code: 127 },
    });
  });
});
