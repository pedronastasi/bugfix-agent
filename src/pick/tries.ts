// The tries of an issue, by the App's own marks (specs/005 § Only the App's own marks count).
import { branchOf, markOf } from '../marks.ts';
import type { Comment, Issue, Pull } from './github.ts';

/** Chosen, not measured (specs/005 § The try is written before the agent starts). */
export const DEAD_AFTER = 24 * 60 * 60 * 1000;

export type Try = {
  number: number;
  /** The comment that says it began. */
  start?: Comment;
  markedDead: boolean;
  result?: Comment;
  pull?: Pull;
  beganAt: number;
};

const same = (one: string | undefined, other: string) => one?.toLowerCase() === other.toLowerCase();

/** The login of an App's account. No person can have one with brackets. */
export const accountOf = (app: string) => `${app}[bot]`;

/** The comments that record a try, by the App itself. */
export const marked = (comments: Comment[], app: string) =>
  comments.flatMap(comment => {
    const mark = same(comment.author, accountOf(app)) ? markOf(comment.text) : undefined;
    return mark ? [{ comment, mark }] : [];
  });

/** In their order. The comments must be in the order of their ids. */
export function triesOf(issue: Issue, comments: Comment[], pulls: Pull[], app: string): Try[] {
  const tries = new Map<number, Try>();
  const at = (number: number, when: number) => {
    const known = tries.get(number) ?? { number, markedDead: false, beganAt: when };
    tries.set(number, known);
    return known;
  };
  for (const { comment, mark } of marked(comments, app)) {
    const known = at(mark.try, comment.createdAt);
    if (mark.kind === 'result') known.result = comment;
    else {
      // Two runs can have written one each: the first has the try.
      known.start ??= comment;
      if (mark.kind === 'dead') known.markedDead = true;
    }
  }
  for (const pull of pulls) {
    const branch = branchOf(pull.branch);
    if (branch?.issue !== issue.number) continue;
    if (!same(pull.author, accountOf(app)) || !same(pull.from, issue.repository)) continue;
    at(branch.try, pull.createdAt).pull = pull;
  }
  return [...tries.values()]
    .map(known => ({ ...known, beganAt: known.start?.createdAt ?? known.beganAt }))
    .sort((one, other) => one.number - other.number);
}

const ended = ({ result, pull, markedDead }: Try) => Boolean(result ?? pull) || markedDead;

export const isGoing = (one: Try, now: number) => !ended(one) && now - one.beganAt < DEAD_AFTER;

/** It died, and its comment does not say so yet. */
export const diedUnmarked = (one: Try, now: number) =>
  !ended(one) && now - one.beganAt >= DEAD_AFTER;

export type LastResult =
  | { kind: 'comment'; text: string }
  | { kind: 'pull request'; title: string; text: string; merged: boolean }
  | { kind: 'did not finish' };

/** People GitHub says belong to the repository. */
const TEAM = ['OWNER', 'MEMBER', 'COLLABORATOR'];

/** What a try after this one is told: how it ended, and what the team wrote since. */
export function toldAfter(
  last: Try,
  comments: Comment[],
): { lastResult: LastResult; comments: { author: string; text: string }[] } {
  const { result, pull, start } = last;
  const after = result ?? (pull ? undefined : start);
  const since = (comment: Comment) =>
    // Ids say the order of two comments; a pull request has only its time.
    after ? comment.id > after.id : comment.createdAt > (pull?.createdAt ?? Infinity);
  return {
    lastResult: result
      ? { kind: 'comment', text: result.text }
      : pull
        ? { kind: 'pull request', title: pull.title, text: pull.text, merged: pull.merged }
        : { kind: 'did not finish' },
    comments: comments
      .filter(
        comment =>
          since(comment) && comment.authorType === 'User' && TEAM.includes(comment.association),
      )
      .map(({ author, text }) => ({ author, text })),
  };
}
