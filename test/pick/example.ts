// The settings of the example in specs/005, read from the spec itself.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const spec = readFileSync(
  join(
    import.meta.dirname,
    '../../specs/005-an-issue-is-tried-once-and-the-try-is-written-first.md',
  ),
  'utf8',
);
export const EXAMPLE = /```json\n([\s\S]+?)```/.exec(spec)?.[1] ?? '';

/** The example with one setting changed, or taken out when no value is given. */
export function exampleWith(path: string, ...value: unknown[]): string {
  type Inside = Record<string, unknown>;
  const settings = JSON.parse(EXAMPLE) as Inside;
  const names = path.split('.');
  const last = names.pop() ?? '';
  const inside = names.reduce((at, name) => at[name] as Inside, settings);
  if (value.length) inside[last] = value[0];
  else delete inside[last];
  return JSON.stringify(settings);
}
