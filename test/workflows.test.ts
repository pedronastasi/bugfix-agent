// specs/000-constitution.md C3: nothing here merges, approves or closes.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const folder = join(import.meta.dirname, '../.github/workflows');
const workflows = readdirSync(folder)
  .filter(name => /\.ya?ml$/.test(name))
  .map(name => {
    const lines = readFileSync(join(folder, name), 'utf8').split('\n');
    return { name, text: lines.filter(line => !/^\s*#/.test(line)).join('\n') };
  });

/** Every write a workflow is given. A new one is added here, where a reviewer sees it. */
const WRITES: Record<string, string[]> = {
  'ci.yml': ['security-events'],
  'deepseek.yml': ['checks', 'pull-requests'],
  'release.yml': ['contents', 'pull-requests'],
};

/** Ways to merge, approve or close: the `gh` commands, the API's paths and fields, and GraphQL. */
const FORBIDDEN = [
  /gh pr (merge|close)/,
  /gh pr review.*(--approve|-a\b)/,
  /gh issue close/,
  /pulls\/[^\s'"]+\/(merge|reviews)\b/,
  /state["']?\s*[=:]\s*["']?closed/,
  /\bAPPROVE\b/,
  /mergePullRequest|enablePullRequestAutoMerge|closeIssue|closePullRequest/,
  /pulls\.merge|automerge|auto-merge/i,
];

describe("this repository's workflows (specs/000 C3)", () => {
  it('are found', () => {
    expect(workflows.length).toBeGreaterThan(0);
  });

  it.each(workflows)('$name never merges, approves or closes', ({ text }) => {
    for (const pattern of FORBIDDEN) expect(text).not.toMatch(pattern);
  });

  it.each(workflows)('$name has only the write access listed for it', ({ name, text }) => {
    expect(text).toMatch(/^permissions:/m);
    expect(text).not.toMatch(/write-all/);
    const writes = [...text.matchAll(/([\w-]+)\s*:\s*['"]?write\b/g)].map(match => match[1]);
    expect(writes.sort()).toEqual(WRITES[name]);
  });

  it.each(workflows)('$name calls other code by a full commit id', ({ text }) => {
    const uses = [...text.matchAll(/uses:\s*(\S+)/g)].map(match => match[1]);
    for (const used of uses) expect(used).toMatch(/^\.\/|@[0-9a-f]{40}$/);
  });
});
