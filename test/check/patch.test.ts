// Spec: specs/003-a-fix-is-proved-by-three-runs-of-the-tests.md § Verification
//
// Runs the real Git on invented patches, in folders of its own.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyChange, inspectChange, type Changed } from '../../src/check/patch.ts';
import { sortChange } from '../../src/check/prove.ts';
import { makePatch, write, type Files } from './project.ts';

const BASE: Files = {
  'src/sum.mjs': 'export const add = (a, b) => a - b;\n',
  'test/old.test.mjs': '// old\n',
  'test/gone.test.mjs': '// gone\n',
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'check-patch-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const folder = (name = 'code') => {
  write(join(root, name), BASE);
  return join(root, name);
};
const patchFile = (text: string) => {
  const file = join(root, 'change.patch');
  writeFileSync(file, text);
  return file;
};

describe('a patch (specs/003 V6)', () => {
  it('is read as files added, edited and deleted', () => {
    const patch = patchFile(
      makePatch(BASE, {
        'src/sum.mjs': 'export const add = (a, b) => a + b;\n',
        'test/old.test.mjs': '// edited\n',
        'test/gone.test.mjs': null,
        'test/with space\tand tab.mjs': '// new\n',
      }),
    );
    const inspection = inspectChange(folder(), patch);
    expect(inspection.applies && [...inspection.files].sort(byPath)).toEqual([
      { path: 'src/sum.mjs', change: 'edited' },
      { path: 'test/gone.test.mjs', change: 'deleted' },
      { path: 'test/old.test.mjs', change: 'edited' },
      { path: 'test/with space\tand tab.mjs', change: 'added' },
    ]);
  });

  it.each([
    ['of other code', makePatch({ 'src/sum.mjs': 'other\n' }, { 'src/sum.mjs': 'more\n' })],
    ['that is empty', ''],
    ['that is not one', 'some words\n'],
    [
      'that writes outside the project',
      '--- /dev/null\n+++ b/../outside.txt\n@@ -0,0 +1 @@\n+out\n',
    ],
    [
      'that writes through a link it makes',
      'diff --git a/way b/way\nnew file mode 120000\n--- /dev/null\n+++ b/way\n@@ -0,0 +1 @@\n+..\n' +
        '\\ No newline at end of file\n' +
        'diff --git a/way/outside.txt b/way/outside.txt\nnew file mode 100644\n--- /dev/null\n' +
        '+++ b/way/outside.txt\n@@ -0,0 +1 @@\n+out\n',
    ],
  ])('%s does not apply', (_name, text) => {
    expect(inspectChange(folder(), patchFile(text))).toEqual({
      applies: false,
      why: 'does not apply',
    });
    expect(existsSync(join(root, 'outside.txt'))).toBe(false);
  });

  it('with a rename is refused, and one that only writes about it is not', () => {
    const rename =
      'diff --git a/src/sum.mjs b/test/sum.mjs\nsimilarity index 100%\n' +
      'rename from src/sum.mjs\nrename to test/sum.mjs\n';
    expect(inspectChange(folder(), patchFile(rename))).toEqual({
      applies: false,
      why: 'has a rename',
    });
    const words = makePatch(BASE, { 'notes.txt': 'rename from here\n' });
    expect(inspectChange(folder('other'), patchFile(words)).applies).toBe(true);
  });

  it('gives the second run exactly the test files, whatever their names', () => {
    const tests = ['test/[ab].mjs', 'test/*.mjs', 'test/what?.mjs', 'test/back\\slash.mjs'];
    const others = ['test/a.mjs', 'test/whatx.mjs', 'src/new.mjs'];
    const all = Object.fromEntries([...tests, ...others].map(path => [path, 'x\n']));
    const code = folder();
    expect(applyChange(code, patchFile(makePatch(BASE, all)), tests)).toBe(true);
    for (const path of tests) expect(existsSync(join(code, path)), path).toBe(true);
    for (const path of others) expect(existsSync(join(code, path)), path).toBe(false);
  });
});

const byPath = (one: Changed, other: Changed) => (one.path < other.path ? -1 : 1);

describe('the files of a change (specs/003 V6)', () => {
  const patterns = ['test/**', '**/*.test.ts'];
  const file = (path: string, change: Changed['change']): Changed => ({ path, change });
  const fix = file('src/sum.ts', 'edited');

  it('are sorted by the patterns, and existing tests are named', () => {
    const files = [
      fix,
      file('test/deep/new.ts', 'added'),
      file('src/sum.test.ts', 'edited'),
      file('test/gone.ts', 'deleted'),
      file('src/test/not-one.ts', 'added'),
    ];
    expect(sortChange(files, patterns)).toEqual({
      tests: ['test/deep/new.ts', 'src/sum.test.ts', 'test/gone.ts'],
      editedTests: ['src/sum.test.ts'],
      deletedTests: ['test/gone.ts'],
    });
  });

  it.each([
    ['no test', [fix]],
    ['only a deleted test', [fix, file('test/gone.ts', 'deleted')]],
    ['no file', []],
  ])('are refused with %s', (_name, files) => {
    expect(sortChange(files, patterns).refused).toBe('the change has no test');
  });

  it('are refused with only tests', () => {
    expect(sortChange([file('test/new.ts', 'added')], patterns).refused).toBe(
      'the change has only tests',
    );
  });
});
