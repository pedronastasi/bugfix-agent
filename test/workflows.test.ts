// specs/000-constitution.md C3: nothing here merges, approves or closes.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const folder = join(import.meta.dirname, '../.github/workflows');
const workflows = readdirSync(folder)
  .filter(name => /\.ya?ml$/.test(name))
  .map(name => ({ name, text: readFileSync(join(folder, name), 'utf8') }));

describe("this repository's workflows (specs/000 C3)", () => {
  it('are found', () => {
    expect(workflows.length).toBeGreaterThan(0);
  });

  it.each(workflows)('$name never merges, approves or closes', ({ text }) => {
    expect(text).not.toMatch(/gh pr (merge|close)|gh pr review.*--approve|gh issue close/);
  });

  it.each(workflows)('$name asks GitHub for no identity', ({ text }) => {
    expect(text).not.toMatch(/id-token\s*:/);
  });

  it.each(workflows)('$name states its permissions at the top', ({ text }) => {
    expect(text).toMatch(/^permissions:/m);
  });
});
