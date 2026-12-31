// Spec: specs/005-an-issue-is-tried-once-and-the-try-is-written-first.md § Verification
//
// Runs the program, against a fake GitHub on this machine.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markLine } from '../../src/marks.ts';
import { readSettings } from '../../src/pick/settings.ts';
import { EXAMPLE, exampleWith } from './example.ts';
import { APP, FakeGithub, HOUR } from './fake-github.ts';

const CLI = resolve(import.meta.dirname, '../../src/pick/cli.ts');
const SHOP = 'example/shop';

type Place = { fake: FakeGithub; folder: string };
let places: Place[];
let fake: FakeGithub;
let folder: string;

/** A GitHub and a folder of its own for one run. */
async function newPlace(): Promise<Place> {
  const place = {
    fake: await new FakeGithub().listen(),
    folder: mkdtempSync(join(tmpdir(), 'pick-cli-')),
  };
  places.push(place);
  // The program uses the machine's clock.
  place.fake.now = Date.now();
  for (const name of ['example/caller', SHOP, 'example/prices']) place.fake.repository(name);
  mkdirSync(join(place.folder, 'out'));
  // From an earlier run.
  writeFileSync(join(place.folder, 'out/picked.json'), '{"taken":[{"number":99}]}');
  writeFileSync(join(place.folder, 'settings.json'), EXAMPLE);
  return place;
}
beforeEach(async () => {
  places = [];
  ({ fake, folder } = await newPlace());
});
afterEach(() => {
  for (const place of places) {
    place.fake.close();
    rmSync(place.folder, { recursive: true, force: true });
  }
});

async function run(env: Record<string, string> = {}, place: Place = { fake, folder }) {
  const { fake, folder } = place;
  const program = spawn(
    process.execPath,
    [CLI, join(folder, 'settings.json'), join(folder, 'out')],
    {
      env: {
        ...{ PATH: process.env.PATH, GITHUB_STEP_SUMMARY: join(folder, 'summary.md') },
        ...{ PICK_APP_KEY_SET: 'true', PICK_MODEL_KEY_SET: 'true', PICK_TOKEN: 'invented' },
        ...{ PICK_APP: APP, GITHUB_REPOSITORY: 'example/caller', GITHUB_API_URL: fake.url },
        ...env,
      },
    },
  );
  let log = '';
  program.stdout.on('data', chunk => (log += chunk));
  program.stderr.on('data', chunk => (log += chunk));
  const status = await new Promise(done => program.once('close', done));
  return {
    ...{ status, log, summary: readFileSync(join(folder, 'summary.md'), 'utf8') },
    picked: JSON.parse(readFileSync(join(folder, 'out/picked.json'), 'utf8')),
  };
}
const NOTHING = { settings: null, taken: [] };

describe('the program', { timeout: 30_000 }, () => {
  it('passes on what was checked, and says what it did (specs/005 V11)', async () => {
    fake.issue(SHOP, 1);
    fake.issue(SHOP, 2, { login: 'example-stranger' });
    const { status, picked, log, summary } = await run();
    expect(status).toBe(0);
    expect(picked).toEqual({
      settings: readSettings(EXAMPLE),
      taken: [
        { repository: SHOP, number: 1, try: 1, byHand: false, file: 'untrusted-shop-1.json' },
      ],
    });
    expect(summary).toBe(
      '### The issues\n\n- Issues looked at: 2\n- Taken: example/shop#1, try 1\n' +
        '- Left: example/shop#2, since its author is not in `authors`\n',
    );
    expect(log).toBe(summary);
    expect(fake.calls[0]?.token).toBe('invented');
  });

  it('takes one issue by hand (specs/005 V4)', async () => {
    fake.issue(SHOP, 1);
    fake.issue(SHOP, 2);
    const { picked } = await run({ PICK_REPOSITORY: SHOP, PICK_ISSUE: '2' });
    expect(picked.taken).toMatchObject([{ number: 2, byHand: true }]);
  });

  it.each(['PICK_APP_KEY_SET', 'PICK_MODEL_KEY_SET'])(
    'does nothing and does not fail while %s is false (specs/005 V5)',
    async name => {
      fake.issue(SHOP, 1);
      // Nothing else is right either.
      writeFileSync(join(folder, 'settings.json'), '{');
      const { status, picked } = await run({ [name]: 'false', PICK_TOKEN: '', PICK_ISSUE: 'x' });
      expect(status).toBe(0);
      expect(picked).toEqual(NOTHING);
      expect(fake.calls).toEqual([]);
    },
  );

  it.each([
    ['PICK_APP_KEY_SET', ''],
    ['PICK_MODEL_KEY_SET', 'yes'],
    ['PICK_TOKEN', ''],
    ['PICK_APP', ''],
    ['PICK_APP', `${APP}[bot]`],
    ['GITHUB_REPOSITORY', ''],
    ['PICK_ISSUE', '1'],
    ['PICK_REPOSITORY', SHOP],
  ])('stops before any request when %s is %j (specs/005 V7)', async (name, value) => {
    fake.issue(SHOP, 1);
    const { status, picked, log } = await run({ [name]: value });
    expect(status).toBe(1);
    expect(picked).toEqual(NOTHING);
    expect(log).toContain('is not set, or is not valid');
    expect(fake.calls).toEqual([]);
  });

  it('stops before any request with a wrong setting, and names it (specs/005 V1)', async () => {
    fake.issue(SHOP, 1);
    writeFileSync(join(folder, 'settings.json'), exampleWith('issues.author', ['x']));
    const { status, picked, summary } = await run();
    expect(status).toBe(1);
    expect(picked).toEqual(NOTHING);
    expect(summary).toContain('issues.author: there is no such setting');
    expect(fake.calls).toEqual([]);
  });

  it('passes on no issue at all when the second fails (specs/005 V7)', async () => {
    fake.issue(SHOP, 1);
    fake.issue(SHOP, 2);
    writeFileSync(join(folder, 'settings.json'), exampleWith('limits.issues', 2));
    fake.fault = ({ method, path }) =>
      method === 'POST' && path.includes('/2/') ? 'error' : undefined;
    const { status, picked } = await run();
    expect(status).toBe(1);
    expect(fake.writes).toHaveLength(2);
    expect(picked).toEqual(NOTHING);
  });
});

describe('the texts of an issue (specs/005 V11)', { timeout: 30_000 }, () => {
  /** An issue on its second try, with the text in every part that a person writes. */
  function recognisable({ fake }: Place) {
    const at = fake.now;
    const issue = fake.issue(SHOP, 1, {
      ...{ title: 'RECOGNISE title', body: 'Stack trace RECOGNISE body' },
      ...{ labels: ['production-error', 'RECOGNISE label'], reopened: [at - HOUR] },
      at: at - 99 * HOUR,
    });
    const mark = (kind: 'started' | 'result') => markLine({ try: 1, kind });
    fake.comment(issue, mark('started'), { at: at - 50 * HOUR });
    fake.comment(issue, `${mark('result')}\nRECOGNISE result`, { at: at - 49 * HOUR });
    const person = { login: 'RECOGNISE-login', type: 'User', at: at - 2 * HOUR };
    fake.comment(issue, 'RECOGNISE team', { ...person, association: 'MEMBER' });
    fake.comment(issue, 'RECOGNISE stranger', person);
    fake.issue(SHOP, 2, { ...issue, number: 2, login: 'RECOGNISE-author', comments: [] });
    fake.pull(SHOP, 'RECOGNISE', { title: 'RECOGNISE', body: 'RECOGNISE', login: 'RECOGNISE' });
  }

  it('are only in the file that is not trusted', async () => {
    recognisable({ fake, folder });
    const { status, log, summary, picked } = await run();
    expect(status).toBe(0);
    for (const file of readdirSync(join(folder, 'out'))) {
      const text = readFileSync(join(folder, 'out', file), 'utf8');
      if (file === 'untrusted-shop-1.json')
        for (const part of ['title', 'body', 'result', 'team'])
          expect(text).toContain(`RECOGNISE ${part}`);
      else expect(text).not.toContain('RECOGNISE');
    }
    expect(picked.taken).toHaveLength(1);
    expect(log + summary).not.toContain('RECOGNISE');
    for (const { body } of fake.writes) expect(body).not.toContain('RECOGNISE');
  });

  it('are not in the log when an answer cannot be read, at each call in turn', async () => {
    recognisable({ fake, folder });
    await run();
    const { length } = fake.calls;
    expect(length).toBeGreaterThan(8);
    const failing = async (at: number) => {
      const place = await newPlace();
      recognisable(place);
      place.fake.fault = (_call, index) => (index === at ? 'not JSON' : undefined);
      return run({}, place);
    };
    const runs = await Promise.all(Array.from({ length }, (_each, at) => failing(at)));
    for (const { status, log, summary, picked } of runs) {
      expect(status).toBe(1);
      expect(log + summary).not.toContain('RECOGNISE');
      expect(log).toContain('not understood');
      expect(picked).toEqual(NOTHING);
    }
  });
});
