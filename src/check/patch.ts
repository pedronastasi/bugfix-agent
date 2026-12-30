// Reads and applies the change. It runs Git, and nothing from the change, and only in a container
// (specs/003 § The change is code from a stranger).
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Changed = { path: string; change: 'added' | 'edited' | 'deleted' };
export type Inspection =
  { applies: true; files: Changed[] } | { applies: false; why: 'does not apply' | 'has a rename' };

const git = (folder: string, args: string[]) => {
  const { status, stdout, error } = spawnSync('git', args, {
    cwd: folder,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (error) throw error;
  return { done: status === 0, stdout };
};

/** A file's own name, as a pattern that matches nothing else. */
const literally = (path: string) => path.replace(/[\\*?[\]]/g, '\\$&');

/** Applies the change, or only what it does to `files`. */
export const applyChange = (folder: string, patch: string, files?: string[]): boolean =>
  git(folder, [
    'apply',
    '--whitespace=nowarn',
    ...(files ?? []).map(path => `--include=${literally(path)}`),
    patch,
  ]).done;

/** Applies the change to `folder`, a copy to throw away, and says what became of each file. */
export function inspectChange(folder: string, patch: string): Inspection {
  // Lines of a file start with a space, a sign or a backslash, so only a header starts like this.
  const lines = readFileSync(patch, 'latin1').split('\n');
  if (lines.some(line => /^(rename|copy) (from|to) /.test(line)))
    return { applies: false, why: 'has a rename' };

  const listed = git(folder, ['apply', '--numstat', '-z', patch]);
  if (!listed.done) return { applies: false, why: 'does not apply' };
  const paths = new Set(
    listed.stdout
      .split('\0')
      .filter(Boolean)
      .map(entry => entry.split('\t').slice(2).join('\t')),
  );
  const exists = (path: string) =>
    lstatSync(join(folder, path), { throwIfNoEntry: false }) !== undefined;
  const before = new Set([...paths].filter(exists));
  if (!applyChange(folder, patch)) return { applies: false, why: 'does not apply' };
  return {
    applies: true,
    files: [...paths].map(path => ({
      path,
      change: !before.has(path) ? 'added' : exists(path) ? 'edited' : 'deleted',
    })),
  };
}
