// How the tries of an issue are recorded on GitHub (specs/005 § Only the App's own marks count).
// `pick` and `publish` both write and read this, so it is in one place.

export type Mark = { try: number; kind: 'started' | 'dead' | 'result' };

export const markLine = ({ try: number, kind }: Mark) =>
  `<!-- bugfix-agent: try ${number} ${kind} -->`;

/** The mark on a comment's first line. Who wrote the comment is for the caller to check. */
export function markOf(body: string): Mark | undefined {
  const found = /^<!-- bugfix-agent: try ([1-9]\d{0,8}) (started|dead|result) -->(?:\r?\n|$)/.exec(
    body,
  );
  return found ? { try: Number(found[1]), kind: found[2] as Mark['kind'] } : undefined;
}

export const branchName = (issue: number, number: number) =>
  `bugfix-agent/issue-${issue}-try-${number}`;

/** The issue and the try in a branch's name. Whose branch it is, is for the caller to check. */
export function branchOf(name: string): { issue: number; try: number } | undefined {
  const found = /^bugfix-agent\/issue-([1-9]\d{0,14})-try-([1-9]\d{0,8})$/.exec(name);
  return found ? { issue: Number(found[1]), try: Number(found[2]) } : undefined;
}
