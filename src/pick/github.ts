// The calls `pick` makes to GitHub, and no others. Every one is sent once. No message holds anything
// of an answer, since an answer holds texts from issues.
import { Stop } from './stop.ts';

export type Issue = {
  repository: string;
  number: number;
  title: string;
  text: string;
  author: string;
  labels: string[];
  createdAt: number;
  open: boolean;
  isPullRequest: boolean;
};

export type Comment = {
  id: number;
  text: string;
  author: string;
  /** GitHub calls people `User` and Apps `Bot`. */
  authorType: string;
  association: string;
  createdAt: number;
};

export type Pull = {
  author: string;
  branch: string;
  /** Where the branch is. A fork that was deleted has none. */
  from: string | undefined;
  title: string;
  text: string;
  open: boolean;
  merged: boolean;
  createdAt: number;
};

export type Visibility = 'public' | 'internal' | 'private';

type Json = Record<string, unknown>;

// Each of these throws when GitHub's answer is not what its documentation says.
const wrong = (): never => {
  throw new TypeError('not understood');
};
const object = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : wrong();
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : wrong());
const text = (value: unknown) => (typeof value === 'string' ? value : wrong());
/** GitHub gives `null` for a text nobody wrote. */
const textOrNone = (value: unknown) => (value === null ? '' : text(value));
const whole = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : wrong());
const time = (value: unknown) => {
  const parsed = Date.parse(text(value));
  return Number.isNaN(parsed) ? wrong() : parsed;
};
/** The author of something whose account was deleted is `null`. */
const user = (value: unknown) => {
  if (value === null) return { login: '', type: '' };
  const { login, type } = object(value);
  return { login: text(login), type: text(type) };
};

function issueFrom(value: unknown, repository: string): Issue {
  const issue = object(value);
  return {
    repository,
    number: whole(issue.number),
    title: text(issue.title),
    text: textOrNone(issue.body),
    author: user(issue.user).login,
    labels: list(issue.labels).map(label =>
      typeof label === 'string' ? label : text(object(label).name),
    ),
    createdAt: time(issue.created_at),
    open: text(issue.state) === 'open',
    isPullRequest: issue.pull_request !== undefined,
  };
}

function commentFrom(value: unknown): Comment {
  const comment = object(value);
  const { login, type } = user(comment.user);
  return {
    id: whole(comment.id),
    text: textOrNone(comment.body),
    author: login,
    authorType: type,
    association: text(comment.author_association),
    createdAt: time(comment.created_at),
  };
}

function pullFrom(value: unknown): Pull {
  const pull = object(value);
  const head = object(pull.head);
  return {
    author: user(pull.user).login,
    branch: text(head.ref),
    from: head.repo === null ? undefined : text(object(head.repo).full_name),
    title: text(pull.title),
    text: textOrNone(pull.body),
    open: text(pull.state) === 'open',
    merged: pull.merged_at !== null && time(pull.merged_at) > 0,
    createdAt: time(pull.created_at),
  };
}

export type Github = ReturnType<typeof createGithub>;

export function createGithub({
  url,
  token,
  patience = 30_000,
}: {
  url: string;
  token: string;
  /** Milliseconds to wait for each answer. */
  patience?: number;
}) {
  async function send<T>(
    { method, address, body }: { method: 'GET' | 'POST' | 'PATCH'; address: string; body?: string },
    expected: number,
    read: (value: unknown) => T,
  ) {
    const says = `${method} ${new URL(address).pathname}`;
    let response: Response;
    let answer: string;
    try {
      response = await fetch(address, {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'bugfix-agent',
          'x-github-api-version': '2026-03-10',
        },
        ...(body !== undefined && { body: JSON.stringify({ body }) }),
        // One would send the token on, or a write twice. A repository that moved gives one.
        redirect: 'manual',
        signal: AbortSignal.timeout(patience),
      });
      answer = await response.text();
    } catch {
      throw new Stop(`${says}: GitHub did not answer`);
    }
    if (response.status !== expected) throw new Stop(`${says}: GitHub answered ${response.status}`);
    try {
      return { value: read(JSON.parse(answer)), link: response.headers.get('link') ?? '' };
    } catch {
      // The error of a JSON that is not valid quotes it.
      throw new Stop(`${says}: GitHub's answer was not understood`);
    }
  }

  const get = async <T>(path: string, read: (value: unknown) => T) =>
    (await send({ method: 'GET', address: url + path }, 200, read)).value;

  /** Each page of a list, for as long as the answers name a next one. */
  async function* pages<T>(path: string, read: (value: unknown) => T): AsyncGenerator<T[]> {
    const seen = new Set<string>();
    let address: string | undefined = url + path;
    while (address) {
      if (seen.has(address) || new URL(address).origin !== new URL(url).origin)
        throw new Stop(`GET ${path.split('?')[0]}: GitHub's next page was not understood`);
      seen.add(address);
      const page: { value: T[]; link: string } = await send({ method: 'GET', address }, 200, all =>
        list(all).map(read),
      );
      yield page.value;
      address = /<([^>]+)>;\s*rel="next"/.exec(page.link)?.[1];
    }
  }

  async function all<T>(path: string, read: (value: unknown) => T) {
    const items: T[] = [];
    for await (const page of pages(path, read)) items.push(...page);
    return items;
  }

  return {
    visibility: (repository: string): Promise<Visibility> =>
      get(`/repos/${repository}`, value => {
        const { visibility } = object(value);
        return visibility === 'public' || visibility === 'internal' || visibility === 'private'
          ? visibility
          : wrong();
      }),

    issue: (repository: string, number: number) =>
      get(`/repos/${repository}/issues/${number}`, value => issueFrom(value, repository)),

    openIssues: (repository: string, label: string) =>
      all(
        `/repos/${repository}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc&per_page=100`,
        value => issueFrom(value, repository),
      ),

    /** In the order of their ids. */
    comments: async (repository: string, issue: number) =>
      (await all(`/repos/${repository}/issues/${issue}/comments?per_page=100`, commentFrom)).sort(
        (one, other) => one.id - other.id,
      ),

    /** When the issue was reopened, each time. */
    reopenings: async (repository: string, issue: number) =>
      (
        await all(`/repos/${repository}/issues/${issue}/events?per_page=100`, value => {
          const { event, created_at: at } = object(value);
          return { event: text(event), at: time(at) };
        })
      )
        .filter(({ event }) => event === 'reopened')
        .map(({ at }) => at),

    /** The pull requests opened since a moment, open or not. */
    async pullsSince(repository: string, since: number) {
      const found: Pull[] = [];
      const path = `/repos/${repository}/pulls?state=all&sort=created&direction=desc&per_page=100`;
      for await (const page of pages(path, pullFrom)) {
        found.push(...page.filter(({ createdAt }) => createdAt >= since));
        if (page.some(({ createdAt }) => createdAt < since)) break;
      }
      return found;
    },

    /** Gives the new comment's id. */
    async comment(repository: string, issue: number, body: string) {
      const address = `${url}/repos/${repository}/issues/${issue}/comments`;
      return (await send({ method: 'POST', address, body }, 201, value => whole(object(value).id)))
        .value;
    },

    async changeComment(repository: string, id: number, body: string) {
      const address = `${url}/repos/${repository}/issues/comments/${id}`;
      await send({ method: 'PATCH', address, body }, 200, () => undefined);
    },
  };
}
