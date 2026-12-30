// Spec: specs/003-a-fix-is-proved-by-three-runs-of-the-tests.md § Verification
//
// Runs the program with a `docker` that only fails, and writes down that it was called.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLI = resolve(import.meta.dirname, '../../src/check/cli.ts');
const SETTINGS = {
  CHECK_INSTALL: 'true',
  CHECK_TEST: 'true',
  CHECK_TEST_FILES: 'test/**',
  CHECK_MINUTES: '1',
};

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'check-cli-'));
  mkdirSync(join(folder, 'base'));
  writeFileSync(join(folder, 'change.patch'), '');
  // From an earlier run.
  writeFileSync(join(folder, 'answer.json'), '{"proved":true}');
  writeFileSync(join(folder, 'docker'), `#!/bin/sh\ntouch "${folder}/called"\nexit 1\n`, {
    mode: 0o755,
  });
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const run = (settings: Record<string, string>) => {
  const { status } = spawnSync(
    process.execPath,
    [CLI, ...['base', 'change.patch', 'answer.json'].map(name => join(folder, name))],
    { env: { PATH: `${folder}:${process.env.PATH}`, ...settings } },
  );
  return {
    status,
    answer: JSON.parse(readFileSync(join(folder, 'answer.json'), 'utf8')),
    called: existsSync(join(folder, 'called')),
  };
};
const NOTHING = { proved: false, reason: 'the check did not finish', step: 'the start' };

describe('the program (specs/003 V7)', () => {
  it('proves nothing where Docker does not work', () => {
    const { status, answer, called } = run(SETTINGS);
    expect(called).toBe(true);
    expect(status).toBe(1);
    expect(answer).toMatchObject(NOTHING);
  });

  it.each([
    ...Object.keys(SETTINGS).map(name => [name, '']),
    ['CHECK_TEST_FILES', ' \n '],
    ['CHECK_MINUTES', 'soon'],
    ['CHECK_MINUTES', '0'],
  ])('starts nothing when %s is %j', (name, value) => {
    const { status, answer, called } = run({ ...SETTINGS, [name]: value });
    expect(called).toBe(false);
    expect(status).toBe(1);
    expect(answer).toMatchObject(NOTHING);
  });
});
