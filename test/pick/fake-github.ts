// Stands in for GitHub: keeps invented issues, answers in pages as GitHub does, and has a clock that
// a test moves. It knows only the calls `pick` may make, and writes down any other.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeComment = {
  id: number;
  body: string;
  login: string;
  type: string;
  association: string;
  at: number;
};
export type FakePull = {
  login: string;
  ref: string;
  from: string | null;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  merged: boolean;
  at: number;
};
export type FakeIssue = {
  number: number;
  title: string;
  body: string | null;
  login: string;
  labels: string[];
  state: 'open' | 'closed';
  isPullRequest: boolean;
  at: number;
  comments: FakeComment[];
  reopened: number[];
};
type FakeRepository = { visibility: unknown; issues: FakeIssue[]; pulls: FakePull[] };

export type Call = { method: string; path: string; token: string; body: string };
/** What goes wrong with a call: an error, or no answer, for a write before or after it is done. */
export type Fault = 'error' | 'silence' | 'silence after' | 'not JSON' | undefined;

export const APP = 'example-fixer';
export const BOT = `${APP}[bot]`;
export const HOUR = 60 * 60 * 1000;
export const START = Date.parse('2026-01-10T12:00:00Z');

const iso = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, 'Z');

export class FakeGithub {
  now = START;
  pageSize = 100;
  repositories = new Map<string, FakeRepository>();
  calls: Call[] = [];
  unexpected: string[] = [];
  fault: (call: Call, index: number) => Fault = () => undefined;
  /** Waited for before a call is answered, to put two runs in an order. */
  before: (call: Call) => Promise<void> | void = () => undefined;
  url = '';
  private lastId = 1000;
  private server = http.createServer((request, response) => void this.answer(request, response));

  async listen() {
    this.server.listen(0, '127.0.0.1');
    await new Promise(resolve => this.server.once('listening', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  close() {
    this.server.closeAllConnections();
    this.server.close();
  }

  get writes() {
    return this.calls.filter(({ method }) => method !== 'GET');
  }

  repository(name: string, visibility: unknown = 'private') {
    const repository: FakeRepository = { visibility, issues: [], pulls: [] };
    this.repositories.set(name, repository);
    return repository;
  }

  /** One that is eligible, but for what is given. */
  issue(repository: string, number: number, given: Partial<FakeIssue> = {}): FakeIssue {
    const issue: FakeIssue = {
      ...{ number, title: `Error ${number}`, body: 'Stack trace\n  at sum', state: 'open' },
      ...{ login: 'example-collector[bot]', labels: ['production-error'], isPullRequest: false },
      ...{ at: START - 100 * HOUR + number * 1000, comments: [], reopened: [] },
      ...given,
    };
    this.repositories.get(repository)?.issues.push(issue);
    return issue;
  }

  comment(issue: FakeIssue, body: string, given: Partial<FakeComment> = {}): FakeComment {
    const comment: FakeComment = {
      ...{ id: ++this.lastId, body, login: BOT, type: 'Bot', association: 'NONE', at: this.now },
      ...given,
    };
    issue.comments.push(comment);
    return comment;
  }

  pull(repository: string, ref: string, given: Partial<FakePull> = {}): FakePull {
    const pull: FakePull = {
      ...{ login: BOT, ref, from: repository, title: 'fix: the sum', body: 'It took away.' },
      ...{ state: 'open', merged: false, at: this.now },
      ...given,
    };
    this.repositories.get(repository)?.pulls.push(pull);
    return pull;
  }

  private async answer(request: http.IncomingMessage, response: http.ServerResponse) {
    let sent = '';
    for await (const chunk of request) sent += chunk;
    const url = new URL(request.url ?? '', this.url);
    const call: Call = {
      method: request.method ?? '',
      path: url.pathname,
      token: request.headers.authorization?.replace('Bearer ', '') ?? '',
      body: sent,
    };
    const index = this.calls.push(call) - 1;
    await this.before(call);
    const fault = this.fault(call, index);
    if (fault === 'silence') return;
    if (fault === 'error') return void response.writeHead(502).end('{"message":"invented"}');
    const [status, value] = this.route(call, url);
    if (fault === 'silence after') return;
    // As a proxy may answer: cut in the middle, with a text of the issue in it.
    if (fault === 'not JSON') return void response.writeHead(status).end('Stack trace RECOGNISE');
    if (!Array.isArray(value)) return void response.writeHead(status).end(JSON.stringify(value));
    const page = Number(url.searchParams.get('page') ?? 1);
    const size = Math.min(this.pageSize, Number(url.searchParams.get('per_page') ?? 30));
    const links: string[] = [];
    const link = (to: number, rel: string) => {
      const other = new URL(url);
      other.searchParams.set('page', String(to));
      links.push(`<${other.href}>; rel="${rel}"`);
    };
    if (page > 1) link(page - 1, 'prev');
    if (page * size < value.length) link(page + 1, 'next');
    response.writeHead(status, links.length ? { link: links.join(', ') } : {});
    response.end(JSON.stringify(value.slice((page - 1) * size, page * size)));
  }

  private route({ method, path, body }: Call, url: URL): [status: number, value: unknown] {
    const [, owner, name, kind, number, more, ...rest] = path.split('/').slice(1);
    const full = `${owner}/${name}`;
    const repository = this.repositories.get(full);
    const query = url.searchParams;
    if (!repository) return [404, { message: 'Not Found' }];
    const issue = repository.issues.find(each => String(each.number) === number);
    const shape = `${method} ${kind ?? ''}${number ? '/one' : ''}${more ? `/${more}` : ''}`;
    if (shape === 'GET ') return [200, { full_name: full, visibility: repository.visibility }];
    if (shape === 'GET issues') {
      const label = query.get('labels');
      if (query.get('sort') !== 'created' || query.get('direction') !== 'asc') return [422, {}];
      const found = repository.issues
        .filter(each => each.state === query.get('state') && each.labels.includes(label ?? ''))
        .sort((one, other) => one.at - other.at);
      return [200, found.map(each => this.issueJson(each))];
    }
    if (shape === 'GET pulls') {
      if (query.get('state') !== 'all' || query.get('direction') !== 'desc') return [422, {}];
      const found = [...repository.pulls].sort((one, other) => other.at - one.at);
      return [200, found.map(pull => this.pullJson(pull))];
    }
    if (shape === 'PATCH issues/one/comments' || rest.length)
      return [404, { message: 'Not Found' }];
    if (method === 'PATCH' && kind === 'issues' && number === 'comments') {
      const all = repository.issues.flatMap(each => each.comments);
      const comment = all.find(({ id }) => String(id) === more);
      if (!comment) return [404, { message: 'Not Found' }];
      comment.body = JSON.parse(body).body;
      return [200, this.commentJson(comment)];
    }
    if (issue && shape === 'GET issues/one') return [200, this.issueJson(issue)];
    if (issue && shape === 'GET issues/one/comments')
      return [200, issue.comments.map(comment => this.commentJson(comment))];
    if (issue && shape === 'GET issues/one/events')
      return [
        200,
        [{ event: 'labeled', created_at: iso(issue.at) }].concat(
          issue.reopened.map(at => ({ event: 'reopened', created_at: iso(at) })),
        ),
      ];
    if (issue && shape === 'POST issues/one/comments')
      return [201, this.commentJson(this.comment(issue, JSON.parse(body).body))];
    this.unexpected.push(`${method} ${path}`);
    return [404, { message: 'Not Found' }];
  }

  private issueJson(issue: FakeIssue) {
    return {
      ...{ number: issue.number, title: issue.title, body: issue.body, state: issue.state },
      user: { login: issue.login, type: issue.login.endsWith('[bot]') ? 'Bot' : 'User' },
      labels: issue.labels.map(name => ({ name })),
      created_at: iso(issue.at),
      ...(issue.isPullRequest && { pull_request: {} }),
    };
  }

  private commentJson(comment: FakeComment) {
    return {
      ...{ id: comment.id, body: comment.body, created_at: iso(comment.at) },
      user: { login: comment.login, type: comment.type },
      author_association: comment.association,
    };
  }

  private pullJson(pull: FakePull) {
    return {
      ...{ title: pull.title, body: pull.body, state: pull.state, created_at: iso(pull.at) },
      user: { login: pull.login, type: 'Bot' },
      merged_at: pull.merged ? iso(pull.at + HOUR) : null,
      head: { ref: pull.ref, repo: pull.from === null ? null : { full_name: pull.from } },
    };
  }
}
