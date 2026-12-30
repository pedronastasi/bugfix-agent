// Invented projects, and changes to them as patches.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export type Files = Record<string, string>;

export function write(folder: string, files: Files): void {
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/** The patch from `base` to `base` with `change`, where `null` deletes a file. */
export function makePatch(base: Files, change: Record<string, string | null>): string {
  const folder = mkdtempSync(join(tmpdir(), 'check-make-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: folder,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    });
  try {
    git('init', '--quiet');
    write(folder, base);
    git('add', '--all');
    const before = git('write-tree').trim();
    for (const [path, text] of Object.entries(change))
      if (text === null) rmSync(join(folder, path));
      else write(folder, { [path]: text });
    git('add', '--all');
    return git('diff', '--cached', '--no-renames', '--binary', before);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
