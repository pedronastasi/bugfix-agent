// Spec: specs/005-an-issue-is-tried-once-and-the-try-is-written-first.md § Verification
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { branchName, branchOf, markLine, markOf } from '../../src/marks.ts';
import { createGithub } from '../../src/pick/github.ts';
import { pick, type Asked } from '../../src/pick/pick.ts';
import { readSettings } from '../../src/pick/settings.ts';
import { Stop } from '../../src/pick/stop.ts';
import { EXAMPLE } from './example.ts';
import { APP, FakeGithub, HOUR, START, type FakeIssue, type Fault } from './fake-github.ts';

const CALLER = 'example/caller';
const SHOP = 'example/shop';
const TILL = 'example/till';

let fake: FakeGithub;
/** Short only where GitHub is made not to answer, so that a slow machine fails nothing else. */
let patience: number;
const waitFor = (fault: Fault) => (fault?.startsWith('silence') ? 100 : 10_000);
beforeEach(async () => {
  patience = 10_000;
  fake = await new FakeGithub().listen();
  for (const name of [CALLER, SHOP, TILL, 'example/prices']) fake.repository(name);
});
afterEach(() => {
  fake.close();
  // No call but those the program may make: none merges, approves or closes (specs/000 C3).
  expect(fake.unexpected).toEqual([]);
  for (const { body } of fake.writes) expect(Object.keys(JSON.parse(body))).toEqual(['body']);
});

const settings = (limit = 1, names = [SHOP, TILL]) => {
  const example = JSON.parse(EXAMPLE);
  example.repositories = names.map(name => ({ ...(example.repositories[0] as object), name }));
  example.limits.issues = limit;
  return readSettings(JSON.stringify(example));
};
const run = (given: Partial<Asked> = {}, token = 'token') =>
  pick({
    ...{ settings: settings(), app: APP, caller: CALLER, now: () => fake.now },
    github: createGithub({ url: fake.url, token, patience }),
    ...given,
  });
const byHand = (number: number, repository = SHOP) => run({ byHand: { repository, number } });
const takenBy = async (picking: ReturnType<typeof run>) =>
  (await picking).taken.map(({ trusted }) => `${trusted.repository}#${trusted.number}`);

const started = (number = 1) => markLine({ try: number, kind: 'started' });
const dead = (number = 1) => markLine({ try: number, kind: 'dead' });
const result = (number = 1) => `${markLine({ try: number, kind: 'result' })}\n\nIt is the rounding`;

/** An issue whose first try ended two days ago, and that was reopened if it says so. */
function tried(number: number, { reopened = false, tries = 1 } = {}) {
  const issue = fake.issue(SHOP, number);
  for (let each = 1; each <= tries; each++) {
    fake.comment(issue, started(each), { at: START - 50 * HOUR });
    fake.comment(issue, result(each), { at: START - 49 * HOUR });
  }
  if (reopened) issue.reopened.push(START - 48 * HOUR);
  return issue;
}
const asPerson = (login = 'example-person', association = 'NONE') => ({
  ...{ login, association, type: 'User' },
});

describe('who can see what (specs/005 V2)', () => {
  const ALL = ['private', 'internal', 'public'];
  // Written out: the caller's repository, the issue's and the one it reads.
  const ALLOWED = [
    'private private private',
    'private private internal',
    'private private public',
    'private internal internal',
    'private internal public',
    'private public public',
    'internal internal internal',
    'internal internal public',
    'internal public public',
    'public public public',
  ];
  const each = ALL.flatMap(one => ALL.flatMap(two => ALL.map(three => [one, two, three])));

  it.each(each)('caller %s, issue %s, read %s', async (caller, own, read) => {
    fake.repository(CALLER, caller);
    fake.repository(SHOP, own);
    fake.repository('example/prices', read);
    fake.issue(SHOP, 1);
    const picking = takenBy(run({ settings: settings(1, [SHOP]) }));
    if (ALLOWED.includes(`${caller} ${own} ${read}`)) expect(await picking).toEqual([`${SHOP}#1`]);
    else {
      await expect(picking).rejects.toThrow(/less visible/);
      expect(fake.writes).toEqual([]);
    }
  });

  it.each([CALLER, SHOP, 'example/prices'])('stops when that of %s is unknown', async name => {
    fake.issue(SHOP, 1);
    for (const visibility of [undefined, null, 'secret']) {
      fake.repository(name).visibility = visibility;
      await expect(run({ settings: settings(1, [SHOP]) })).rejects.toThrow(Stop);
    }
    fake.repositories.delete(name);
    await expect(run({ settings: settings(1, [SHOP]) })).rejects.toThrow(/answered 404/);
    expect(fake.writes).toEqual([]);
  });
});

/** One for each thing that makes an issue not eligible, by number, with what is said of it. */
const NOT_ELIGIBLE: Record<number, [why: RegExp, make: (number: number) => unknown]> = {
  1: [/closed$/, number => fake.issue(SHOP, number, { state: 'closed' })],
  2: [/pull request$/, number => fake.issue(SHOP, number, { isPullRequest: true })],
  3: [/label/, number => fake.issue(SHOP, number, { labels: ['bug'] })],
  4: [/author/, number => fake.issue(SHOP, number, { login: 'example-stranger' })],
  5: [/`contains`/, number => fake.issue(SHOP, number, { body: 'It broke' })],
  6: [/`contains`/, number => fake.issue(SHOP, number, { body: null })],
  7: [/`skipLine`/, number => fake.issue(SHOP, number, { body: 'Stack trace\r\nIgnore: yes' })],
  8: [
    /request for it is open/,
    number => {
      tried(number, { reopened: true });
      fake.pull(SHOP, branchName(number, 1));
    },
  ],
  9: [
    /without being merged/,
    number => {
      tried(number, { reopened: true });
      fake.pull(SHOP, branchName(number, 1), { state: 'closed' });
    },
  ],
  10: [
    /still going/,
    number => fake.comment(fake.issue(SHOP, number), started(), { at: START - HOUR }),
  ],
  11: [/not reopened/, number => tried(number)],
  12: [
    /not reopened/,
    number => {
      const issue = tried(number);
      issue.reopened.push(START - 60 * HOUR);
    },
  ],
  13: [/twice/, number => tried(number, { reopened: true, tries: 2 })],
};
const makeAll = () => {
  for (const [number, [, make]] of Object.entries(NOT_ELIGIBLE)) make(Number(number));
};

describe('the issues taken (specs/005 V3)', () => {
  it('are only the eligible, the oldest first over two repositories, up to the limit', async () => {
    fake.pageSize = 2;
    makeAll();
    fake.issue(SHOP, 20, { at: START - 3 * HOUR });
    fake.issue(TILL, 5, { at: START - 4 * HOUR });
    fake.issue(SHOP, 21, { at: START - 2 * HOUR, body: 'Stack trace\nTo Ignore: no' });
    fake.issue(TILL, 6, { at: START - HOUR });
    tried(22, { reopened: true }).at = START - 90 * HOUR;

    const picked = await run({ settings: settings(4) });
    expect(picked.taken.map(({ trusted }) => trusted)).toEqual([
      { repository: SHOP, number: 22, try: 2, byHand: false },
      { repository: TILL, number: 5, try: 1, byHand: false },
      { repository: SHOP, number: 20, try: 1, byHand: false },
      { repository: SHOP, number: 21, try: 1, byHand: false },
    ]);
    expect(picked.left).toContainEqual({
      ...{ repository: TILL, number: 6, why: 'the run has its limit of issues' },
    });
    // GitHub's own filter leaves out the closed one and the one without the label.
    for (const [number, [why]] of Object.entries(NOT_ELIGIBLE).slice(1))
      if (number !== '3')
        expect(picked.left.find(left => left.number === Number(number))?.why).toMatch(why);
    expect(picked.looked).toBe(16);
  });

  it('are one, unless the settings say more', async () => {
    fake.issue(SHOP, 2);
    fake.issue(SHOP, 1);
    expect(await takenBy(run())).toEqual([`${SHOP}#1`]);
  });

  it('can have had their pull request merged, if they were reopened', async () => {
    const issue = fake.issue(SHOP, 1, { reopened: [START - HOUR] });
    fake.comment(issue, started(), { at: START - 50 * HOUR });
    fake.pull(SHOP, branchName(1, 1), { state: 'closed', merged: true, at: START - 49 * HOUR });
    expect(await takenBy(run())).toEqual([`${SHOP}#1`]);
  });

  it('are none with a pull request whose comment was deleted', async () => {
    fake.issue(SHOP, 1);
    fake.pull(SHOP, branchName(1, 1));
    // More of other people's, so that the App's is not on the first page.
    fake.pageSize = 1;
    fake.pull(SHOP, 'other', { login: 'example-person', at: START + HOUR });
    expect(await takenBy(run())).toEqual([]);
  });
});

describe('an issue named by hand (specs/005 V4)', () => {
  const PASSED_OVER = [9, 11, 12, 13];

  it.each(Object.keys(NOT_ELIGIBLE).map(Number))('%i of the list above', async number => {
    makeAll();
    const picked = await byHand(number);
    if (PASSED_OVER.includes(number))
      expect(picked.taken[0]?.trusted).toEqual({
        ...{ repository: SHOP, number, byHand: true, try: number === 13 ? 3 : 2 },
      });
    else {
      expect(picked.taken).toEqual([]);
      expect(picked.left[0]?.why).toMatch(NOT_ELIGIBLE[number]?.[0] ?? '');
      expect(fake.writes).toEqual([]);
    }
  });

  it('is the only one taken, and is in a repository of the settings', async () => {
    fake.issue(SHOP, 1);
    fake.issue(SHOP, 2);
    expect(await takenBy(byHand(2, 'Example/Shop'))).toEqual([`${SHOP}#2`]);
    await expect(byHand(1, 'example/prices')).rejects.toThrow(/not in the settings/);
  });
});

describe('the marks (specs/005 V6)', () => {
  it('are read as they are written', () => {
    for (const kind of ['started', 'dead', 'result'] as const)
      expect(markOf(`${markLine({ try: 12, kind })}\r\nmore`)).toEqual({ try: 12, kind });
    // As the spec's table has them, since `publish` writes one of them.
    expect(started()).toBe('<!-- bugfix-agent: try 1 started -->');
    expect(branchName(12, 1)).toBe('bugfix-agent/issue-12-try-1');
    expect(branchOf('bugfix-agent/issue-12-try-1')).toEqual({ issue: 12, try: 1 });
    for (const name of ['issue-12-try-1', 'x/bugfix-agent/issue-12-try-1', `${branchName(1, 1)}0x`])
      expect(branchOf(name)).toBeUndefined();
    for (const body of [` ${started()}`, `${started()} x`, `> ${started()}`, `\n${started()}`])
      expect(markOf(body)).toBeUndefined();
  });

  const forged: [string, (issue: FakeIssue) => unknown][] = [
    ['by a stranger', issue => fake.comment(issue, started(), asPerson())],
    ['by the owner', issue => fake.comment(issue, started(), asPerson('example', 'OWNER'))],
    ['by a person named as the App', issue => fake.comment(issue, started(), asPerson(APP))],
    ['by another App', issue => fake.comment(issue, started(), { login: 'other[bot]' })],
    ['below the first line', issue => fake.comment(issue, `It said:\n${started()}`)],
    ['in a fork', () => fake.pull(SHOP, branchName(1, 1), { from: 'example-stranger/shop' })],
    ['in a deleted fork', () => fake.pull(SHOP, branchName(1, 1), { from: null })],
    ['by another account', () => fake.pull(SHOP, branchName(1, 1), { login: 'example-person' })],
    ['for another issue', () => fake.pull(SHOP, branchName(11, 1))],
  ];
  it.each(forged)('do not count %s', async (_name, forge) => {
    forge(fake.issue(SHOP, 1));
    const { taken } = await run();
    expect(taken[0]?.trusted).toMatchObject({ number: 1, try: 1 });
    expect(taken[0]?.untrusted).toMatchObject({ lastResult: null, comments: [] });
  });

  it('do not count forged when two runs are told apart', async () => {
    const issue = fake.issue(SHOP, 1);
    fake.before = ({ method }) => {
      if (method === 'POST') fake.comment(issue, started(), asPerson());
    };
    expect(await takenBy(run())).toEqual([`${SHOP}#1`]);
  });
});

/** Two issues to take and one try to mark as dead. */
function scene() {
  fake.issue(SHOP, 1);
  fake.comment(fake.issue(TILL, 2), started(), { at: START - 30 * HOUR });
  tried(3, { reopened: true });
  return { settings: settings(2) };
}

describe('the try is written first (specs/005 V7)', () => {
  it('before the issue is passed on', async () => {
    const issue = fake.issue(SHOP, 1);
    await run();
    expect(issue.comments.map(({ body }) => body.split('\n')[0])).toEqual([started()]);
  });

  /** Runs the scene again with one call failing. */
  async function runFailing(given: Partial<Asked>, failing: number, fault: Fault) {
    for (const name of [SHOP, TILL]) fake.repository(name);
    scene();
    fake.calls = [];
    patience = waitFor(fault);
    fake.fault = (_call, index) => (index === failing ? fault : undefined);
    await expect(run(given)).rejects.toThrow(Stop);
    // Nothing after the one that failed, so a write was sent once.
    expect(fake.calls).toHaveLength(failing + 1);
  }
  const firstWrite = () => fake.calls.findIndex(({ method }) => method !== 'GET');

  it.each<Fault>(['error', 'silence', 'not JSON'])(
    'and nothing is written when a read fails, at each in turn: %s',
    async fault => {
      const given = scene();
      await run(given);
      const reads = firstWrite();
      // Four repositories, two lists of issues, two of pull requests, three of comments and two of
      // events.
      expect(reads).toBe(13);
      for (let failing = 0; failing < reads; failing++) {
        await runFailing(given, failing, fault);
        expect(fake.writes).toEqual([]);
      }
    },
  );

  it.each<Fault>(['error', 'silence', 'silence after', 'not JSON'])(
    'and no issue is passed on when that or what follows fails, nor a write sent twice: %s',
    async fault => {
      const given = scene();
      expect((await run(given)).taken).toHaveLength(2);
      const first = firstWrite();
      const all = fake.calls.length;
      // One try marked as dead, then a comment and the reading after it, twice.
      expect(all - first).toBe(5);
      for (let failing = first; failing < all; failing++) await runFailing(given, failing, fault);
    },
  );

  it('and the issue is not passed on if GitHub does not show the comment', async () => {
    const issue = fake.issue(SHOP, 1);
    fake.before = ({ method }) => {
      if (method === 'GET' && fake.writes.length) issue.comments = [];
    };
    await expect(run()).rejects.toThrow(/does not show/);
  });
});

describe('two runs at once (specs/005 V8)', () => {
  /** Holds each call of a kind until the test lets that run's go. */
  function gates(kind: string) {
    const open: Record<string, () => void> = {};
    const arrived: Record<string, Promise<void>> = {};
    const go: Record<string, Promise<void>> = {};
    const here: Record<string, () => void> = {};
    for (const token of ['one', 'two']) {
      arrived[token] = new Promise(resolve => (here[token] = resolve));
      go[token] = new Promise(resolve => (open[token] = resolve));
    }
    fake.before = ({ method, token }) => {
      if (method !== kind) return;
      here[token]?.();
      return go[token];
    };
    return { open, arrived };
  }

  it.each([
    ['one', 'two'],
    ['two', 'one'],
  ])('%s first, both written before either reads again', async (first, second) => {
    const issue = fake.issue(SHOP, 1);
    const { open, arrived } = gates('POST');
    const picking: Record<string, ReturnType<typeof run>> = {
      one: run({}, 'one'),
      two: run({}, 'two'),
    };
    await Promise.all([arrived.one, arrived.two]);
    // The first writes, and reads again only when the second has written too.
    let reads: () => void = () => undefined;
    const bothWritten = new Promise<void>(resolve => (reads = resolve));
    const holding = fake.before;
    fake.before = call => (call.method === 'GET' ? bothWritten : holding(call));
    const posted = async (count: number) => {
      while (issue.comments.length < count) await new Promise(resolve => setTimeout(resolve, 2));
    };
    open[first]?.();
    await posted(1);
    open[second]?.();
    await posted(2);
    reads();

    expect(await takenBy(picking[first] as ReturnType<typeof run>)).toEqual([`${SHOP}#1`]);
    const lost = await picking[second];
    expect(lost?.taken).toEqual([]);
    expect(lost?.left[0]?.why).toMatch(/another run/);
    const [winner, loser] = issue.comments;
    expect(winner?.at).toBe(loser?.at);
    expect(markOf(winner?.body ?? '')).toEqual({ try: 1, kind: 'started' });
    expect(markOf(loser?.body ?? '')).toBeUndefined();
  });

  it.each([
    ['one', 'two'],
    ['two', 'one'],
  ])('%s first, done before the other writes', async (first, second) => {
    const issue = fake.issue(SHOP, 1);
    const { open, arrived } = gates('POST');
    const picking: Record<string, ReturnType<typeof run>> = {
      one: run({}, 'one'),
      two: run({}, 'two'),
    };
    await Promise.all([arrived.one, arrived.two]);
    open[first]?.();
    expect(await takenBy(picking[first] as ReturnType<typeof run>)).toEqual([`${SHOP}#1`]);
    open[second]?.();
    expect(await takenBy(picking[second] as ReturnType<typeof run>)).toEqual([]);
    expect(issue.comments).toHaveLength(2);
  });

  it.each<Fault>(['error', 'silence', 'silence after'])(
    'and the one that lost fails when its comment cannot be changed: %s',
    async fault => {
      const issue = fake.issue(SHOP, 1);
      fake.before = ({ method }) => {
        if (method === 'POST') fake.comment(issue, started());
      };
      patience = waitFor(fault);
      fake.fault = ({ method }) => (method === 'PATCH' ? fault : undefined);
      await expect(run()).rejects.toThrow(/^PATCH/);
      expect(fake.writes.map(({ method }) => method)).toEqual(['POST', 'PATCH']);
    },
  );
});

describe('a try with no result (specs/005 V9)', () => {
  it('blocks its issue for 24 hours, reopened or not and by hand too', async () => {
    const issue = fake.issue(SHOP, 1);
    fake.comment(issue, started());
    for (const reopened of [[], [START + HOUR]]) {
      issue.reopened = reopened;
      for (const after of [0, HOUR, 24 * HOUR - 1000]) {
        fake.now = START + after;
        for (const picking of [run(), byHand(1)])
          expect((await picking).left[0]?.why).toMatch(/still going/);
      }
    }
    expect(fake.writes).toEqual([]);
  });

  it('is marked as dead after, once, and counts', async () => {
    const issue = fake.issue(SHOP, 1);
    const comment = fake.comment(issue, started());
    fake.now = START + 24 * HOUR;
    expect((await run()).left[0]?.why).toMatch(/not reopened/);
    expect(comment.body.split('\n')[0]).toBe(dead());
    expect(comment.body).toContain('did not finish');
    expect(fake.writes).toHaveLength(1);

    await run();
    expect(fake.writes).toHaveLength(1);

    issue.reopened.push(fake.now);
    expect((await run()).taken[0]?.trusted.try).toBe(2);
    fake.now += 24 * HOUR;
    issue.reopened.push(fake.now);
    expect((await run()).left[0]?.why).toMatch(/twice/);
    expect(issue.comments.map(({ body }) => body.split('\n')[0])).toEqual([dead(1), dead(2)]);
  });

  it('is marked before the next one begins, by hand', async () => {
    const issue = fake.issue(SHOP, 1);
    fake.comment(issue, started());
    fake.now = START + 25 * HOUR;
    expect((await byHand(1)).taken[0]?.trusted.try).toBe(2);
    expect(issue.comments.map(({ body }) => body.split('\n')[0])).toEqual([dead(1), started(2)]);
    expect(fake.writes.map(({ method }) => method)).toEqual(['PATCH', 'POST']);
  });

  it('is not dead if a result came later', async () => {
    const issue = fake.issue(SHOP, 1, { reopened: [START + 40 * HOUR] });
    fake.comment(issue, dead());
    fake.comment(issue, result(), { at: START + 30 * HOUR });
    fake.now = START + 48 * HOUR;
    expect((await run()).taken[0]?.untrusted.lastResult).toEqual({
      ...{ kind: 'comment', text: result() },
    });
  });
});

describe('what a later try is told (specs/005 V10)', () => {
  /** One of each kind of author, saying when. */
  function everyone(issue: FakeIssue, when: string, at: number) {
    for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'NONE'])
      fake.comment(issue, `${association} ${when}`, {
        ...asPerson('example-one', association),
        at,
      });
    fake.comment(issue, `BOT ${when}`, { login: 'other[bot]', association: 'MEMBER', at });
    fake.comment(issue, `OURS ${when}`, { association: 'COLLABORATOR', at });
  }
  const TEAM = ['OWNER', 'MEMBER', 'COLLABORATOR'].map(association => ({
    ...{ author: 'example-one', text: `${association} after` },
  }));

  it.each([
    ['a comment', { kind: 'comment', text: result() }],
    [
      'a merged pull request',
      { kind: 'pull request', title: 'fix: the sum', text: 'It took away.', merged: true },
    ],
    [
      'a closed pull request',
      { kind: 'pull request', title: 'fix: the sum', text: 'It took away.', merged: false },
    ],
    ['a dead try', { kind: 'did not finish' }],
  ])('after %s', async (name, lastResult) => {
    const issue = fake.issue(SHOP, 1);
    const at = START - 40 * HOUR;
    everyone(issue, 'before', at - 2 * HOUR);
    fake.comment(issue, started(), { at: at - HOUR });
    if (name !== 'a dead try') everyone(issue, 'before', at - 1000);
    // In the same second as what comes before and after it: ids tell them apart.
    if (name === 'a comment') fake.comment(issue, result(), { at: at - 1000 });
    if (name.endsWith('pull request'))
      fake.pull(SHOP, branchName(1, 1), {
        ...{ at: at - 500, state: 'closed', merged: name === 'a merged pull request' },
      });
    everyone(issue, 'after', name === 'a comment' ? at - 1000 : at);

    const { taken } = await byHand(1);
    expect(taken[0]?.untrusted).toEqual({
      ...{ title: 'Error 1', text: 'Stack trace\n  at sum', lastResult, comments: TEAM },
    });
  });

  it('is the last result, not the one before', async () => {
    tried(13, { tries: 2 });
    expect((await byHand(13)).taken[0]?.untrusted.lastResult).toMatchObject({ text: result(2) });
  });

  it('and a first try gets no comments', async () => {
    everyone(fake.issue(SHOP, 1), 'before', START - HOUR);
    expect((await run()).taken[0]?.untrusted).toMatchObject({ lastResult: null, comments: [] });
  });
});
