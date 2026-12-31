// Chooses the issues of a run and records each try before anything else starts (specs/005).
import { markLine } from '../marks.ts';
import type { Comment, Github, Issue, Visibility } from './github.ts';
import type { Settings } from './settings.ts';
import { Stop } from './stop.ts';
import {
  diedUnmarked,
  isGoing,
  marked,
  toldAfter,
  triesOf,
  type LastResult,
  type Try,
} from './tries.ts';

/** What the other jobs may trust of an issue. */
export type Taken = { repository: string; number: number; try: number; byHand: boolean };

/** What they may not: other people wrote all of it. */
export type Untrusted = {
  title: string;
  text: string;
  lastResult: LastResult | null;
  comments: { author: string; text: string }[];
};

export type Picked = {
  looked: number;
  taken: { trusted: Taken; untrusted: Untrusted }[];
  /** The issues left, and why, in our words. */
  left: { repository: string; number: number; why: string }[];
};

export type Asked = {
  settings: Settings;
  github: Github;
  /** The App's slug, which its account is named after. */
  app: string;
  /** The repository the run belongs to. */
  caller: string;
  /** The one issue a person named. */
  byHand?: { repository: string; number: number };
  now?: () => number;
};

const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const SEEN_BY: Record<Visibility, number> = { private: 0, internal: 1, public: 2 };

/** Stops the run where private code could reach more people (specs/005 § Private code). */
async function checkVisibility({ settings, github, caller }: Asked) {
  const known = new Map<string, number>();
  const seenBy = async (repository: string) => {
    const name = repository.toLowerCase();
    const seen = known.get(name) ?? SEEN_BY[await github.visibility(repository)];
    known.set(name, seen);
    return seen;
  };
  const callers = await seenBy(caller);
  for (const { name, reads } of settings.repositories) {
    const own = await seenBy(name);
    if (own < callers) throw new Stop(`${name} is less visible than the repository of this run`);
    for (const read of reads) {
      const other = await seenBy(read.name);
      if (other < own) throw new Stop(`${read.name} is less visible than ${name}, which reads it`);
      if (other < callers)
        throw new Stop(`${read.name} is less visible than the repository of this run`);
    }
  }
}

/** Why an issue is left by what it says itself, if it is. */
function leftForItself(issue: Issue, { label, authors, contains, skipLine }: Settings['issues']) {
  if (issue.isPullRequest) return 'it is a pull request';
  if (!issue.open) return 'it is closed';
  if (!issue.labels.some(name => same(name, label))) return 'it does not have the label';
  if (!authors.some(author => same(author, issue.author))) return 'its author is not in `authors`';
  if (contains !== undefined && !issue.text.includes(contains))
    return 'its text does not hold `contains`';
  if (skipLine !== undefined && issue.text.split(/\r\n|\r|\n/).some(at => at.startsWith(skipLine)))
    return 'a line of it starts with `skipLine`';
  return undefined;
}

/** Why an issue is left by what was done about it before, if it is. */
async function leftForItsTries(
  issue: Issue,
  tries: Try[],
  { github, byHand }: Asked,
  now: number,
): Promise<string | undefined> {
  if (tries.some(({ pull }) => pull?.open)) return 'a pull request for it is open';
  if (tries.some(one => isGoing(one, now))) return 'a try of it is still going';
  if (byHand) return undefined;
  if (tries.some(({ pull }) => pull && !pull.merged))
    return 'a pull request for it was closed without being merged';
  const last = tries.at(-1);
  if (!last) return undefined;
  if (last.number > 1) return 'it was tried twice';
  const reopened = await github.reopenings(issue.repository, issue.number);
  return reopened.some(at => at > last.beganAt)
    ? undefined
    : 'it was tried, and not reopened since';
}

type Candidate = { issue: Issue; comments: Comment[]; tries: Try[] };

async function issuesOf({ settings, github, byHand }: Asked): Promise<Issue[]> {
  if (byHand) {
    const known = settings.repositories.find(({ name }) => same(name, byHand.repository));
    if (!known) throw new Stop('the repository named by hand is not in the settings');
    return [await github.issue(known.name, byHand.number)];
  }
  // A page can move while the next one is read, and give an issue twice.
  const issues = new Map<string, Issue>();
  for (const { name } of settings.repositories)
    for (const issue of await github.openIssues(name, settings.issues.label))
      issues.set(`${name}#${issue.number}`, issue);
  return [...issues.values()].sort((one, other) => one.createdAt - other.createdAt);
}

/** Writes that the try began. False if another run began it first. */
async function begin(issue: Issue, number: number, { github, app }: Asked): Promise<boolean> {
  const { repository } = issue;
  const own = await github.comment(
    repository,
    issue.number,
    `${markLine({ try: number, kind: 'started' })}\n\nTry ${number} of this issue began. Its result comes as a comment here or as a pull request.`,
  );
  const now = marked(await github.comments(repository, issue.number), app).filter(
    ({ mark }) => mark.try === number,
  );
  // An answer without the comment just written is from before it, and may miss another run's too.
  if (!now.some(({ comment }) => comment.id === own))
    throw new Stop(`${repository}#${issue.number}: GitHub does not show the comment of the try`);
  if (!now.some(({ comment }) => comment.id < own)) return true;
  await github.changeComment(
    repository,
    own,
    `Another run began try ${number} of this issue first, so this one left it.`,
  );
  return false;
}

/** Everything is read before anything is written. Any failure throws, and then nothing is taken. */
export async function pick(asked: Asked): Promise<Picked> {
  const { settings, github, app, byHand } = asked;
  const now = (asked.now ?? Date.now)();
  await checkVisibility(asked);

  const issues = await issuesOf(asked);
  const left: Picked['left'] = [];
  const leave = ({ repository, number }: Issue, why: string) =>
    left.push({ repository, number, why });

  const possible = issues.filter(issue => {
    const why = leftForItself(issue, settings.issues);
    if (why) leave(issue, why);
    return !why;
  });

  const eligible: Candidate[] = [];
  const died: { issue: Issue; id: number; number: number }[] = [];
  for (const { name } of settings.repositories) {
    const here = possible.filter(({ repository }) => repository === name);
    if (!here.length) continue;
    // No pull request for an issue is older than the issue.
    const since = Math.min(...here.map(({ createdAt }) => createdAt));
    const pulls = await github.pullsSince(name, since);
    for (const issue of here) {
      const comments = await github.comments(name, issue.number);
      const tries = triesOf(issue, comments, pulls, app);
      for (const one of tries)
        if (one.start && diedUnmarked(one, now))
          died.push({ issue, id: one.start.id, number: one.number });
      const why = await leftForItsTries(issue, tries, asked, now);
      if (why) leave(issue, why);
      else eligible.push({ issue, comments, tries });
    }
  }
  eligible.sort((one, other) => one.issue.createdAt - other.issue.createdAt);

  for (const { issue, id, number } of died)
    await github.changeComment(
      issue.repository,
      id,
      `${markLine({ try: number, kind: 'dead' })}\n\nTry ${number} of this issue did not finish: no result came within 24 hours.`,
    );

  const taken: Picked['taken'] = [];
  const most = byHand ? 1 : settings.limits.issues;
  for (const { issue } of eligible.slice(most)) leave(issue, 'the run has its limit of issues');
  for (const { issue, comments, tries } of eligible.slice(0, most)) {
    const last = tries.at(-1);
    const number = (last?.number ?? 0) + 1;
    if (!(await begin(issue, number, asked))) {
      leave(issue, 'another run began this try first');
      continue;
    }
    taken.push({
      trusted: {
        repository: issue.repository,
        number: issue.number,
        try: number,
        byHand: Boolean(byHand),
      },
      untrusted: {
        title: issue.title,
        text: issue.text,
        ...(last ? toldAfter(last, comments) : { lastResult: null, comments: [] }),
      },
    });
  }
  return { looked: issues.length, taken, left };
}
