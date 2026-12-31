// Spec: specs/005-an-issue-is-tried-once-and-the-try-is-written-first.md § Verification
import { describe, expect, it } from 'vitest';
import { readSettings } from '../../src/pick/settings.ts';
import { Stop } from '../../src/pick/stop.ts';
import { EXAMPLE, exampleWith } from './example.ts';

const said = (json: string) => {
  try {
    readSettings(json);
  } catch (error) {
    expect(error).toBeInstanceOf(Stop);
    return (error as Stop).message;
  }
  return 'nothing';
};

describe('the settings (specs/005 V1)', () => {
  it('are read as the example, with the defaults', () => {
    expect(readSettings(EXAMPLE)).toEqual({
      repositories: [
        {
          ...{ name: 'example/shop', install: 'npm ci', test: 'npm test', testFiles: ['test/**'] },
          reads: [{ name: 'example/prices', version: 'v2.1.0' }],
          publicPullRequests: false,
        },
      ],
      issues: {
        ...{ label: 'production-error', authors: ['example-collector[bot]'] },
        ...{ contains: 'Stack trace', skipLine: 'Ignore:' },
      },
      model: { provider: 'openai', name: 'example-model' },
      limits: {
        ...{ agentMinutes: 20, stepMinutes: 10, issues: 1, requests: 200, files: 10, lines: 400 },
      },
      ...{ mask: ['customer-\\d+'], paths: ['db/migrations/**'], titlePrefix: 'fix: ' },
    });
  });

  it('are read without any that may be left out', () => {
    const settings = JSON.parse(EXAMPLE);
    for (const name of ['mask', 'paths', 'titlePrefix']) delete settings[name];
    for (const name of ['contains', 'skipLine']) delete settings.issues[name];
    for (const name of ['reads', 'publicPullRequests']) delete settings.repositories[0][name];
    const read = readSettings(JSON.stringify(settings));
    expect(read).toMatchObject({ mask: [], paths: [], titlePrefix: '' });
    expect(read.repositories[0]).toMatchObject({ reads: [], publicPullRequests: false });
    expect(read.issues).toEqual({
      label: 'production-error',
      authors: ['example-collector[bot]'],
    });
  });

  it('may have an empty prefix and empty lists, as when they are left out', () => {
    for (const [path, empty] of [
      ['titlePrefix', ''],
      ['mask', []],
      ['paths', []],
      ['repositories.0.reads', []],
    ] as const)
      expect(readSettings(exampleWith(path, empty))).toEqual(readSettings(exampleWith(path)));
  });

  it('keep the limits that are given', () => {
    const limits = { agentMinutes: 1, stepMinutes: 2, issues: 3, requests: 4, files: 5, lines: 6 };
    expect(readSettings(exampleWith('limits', limits)).limits).toEqual(limits);
  });

  it.each([
    'repositories',
    'repositories.0.name',
    'repositories.0.install',
    'repositories.0.test',
    'repositories.0.testFiles',
    'repositories.0.reads.0.name',
    'repositories.0.reads.0.version',
    'issues',
    'issues.label',
    'issues.authors',
    'model',
    'model.provider',
    'model.name',
    'limits',
    'limits.agentMinutes',
    'limits.stepMinutes',
  ])('stop the run without %s', path => {
    const name = path.replace(/\.(\d)/g, '[$1]');
    expect(said(exampleWith(path))).toBe(`${name}: is missing`);
  });

  it.each(['', 'repositories.0.', 'repositories.0.reads.0.', 'issues.', 'model.', 'limits.'])(
    'stop the run with an unknown name in "%s"',
    path => {
      const name = `${path}author`.replace(/\.(\d)/g, '[$1]');
      expect(said(exampleWith(`${path}author`, 'x'))).toBe(`${name}: there is no such setting`);
    },
  );

  it.each([
    ['repositories', {}],
    ['repositories.0', 'example/shop'],
    ['repositories.0.name', 1],
    ['repositories.0.name', 'shop'],
    ['repositories.0.name', 'example/..'],
    ['repositories.0.install', ['npm ci']],
    ['repositories.0.test', null],
    ['repositories.0.testFiles', 'test/**'],
    ['repositories.0.testFiles.0', 1],
    ['repositories.0.testFiles', []],
    ['repositories.0.reads', {}],
    ['repositories.0.reads.0', 'example/prices'],
    ['repositories.0.reads.0.name', '../prices'],
    ['repositories.0.reads.0.version', 2],
    ['repositories.0.publicPullRequests', 'false'],
    ['issues', []],
    ['issues.label', 1],
    ['issues.label', 'one,two'],
    ['issues.authors', 'example-collector[bot]'],
    ['issues.authors', []],
    ['issues.authors.0', ''],
    ['issues.contains', null],
    ['issues.contains', ''],
    ['issues.skipLine', false],
    ['issues.skipLine', ''],
    ['model', 'openai'],
    ['model.provider', 1],
    ['model.provider', 'teleport'],
    ['model.provider', 'constructor'],
    ['model.name', ''],
    ['limits', null],
    ['limits.agentMinutes', '20'],
    ['limits.agentMinutes', 361],
    ['limits.stepMinutes', 0],
    ['limits.issues', 1.5],
    ['limits.requests', -1],
    ['limits.files', true],
    ['limits.lines', null],
    ['mask', 'customer-\\d+'],
    ['mask.0', 1],
    ['mask.0', 'customer-('],
    ['paths', 'db/**'],
    ['paths.0', {}],
    ['paths.0', ''],
    ['mask.0', ''],
    ['titlePrefix', 1],
  ])('stop the run when %s is %j', (path, value) => {
    const name = path.replace(/\.(\d)/g, '[$1]');
    expect(said(exampleWith(path, value)).startsWith(`${name}: `)).toBe(true);
  });

  it('stop the run with a model that does more than run', () => {
    const model = { provider: 'openrouter', name: 'some/model:online' };
    expect(said(exampleWith('model', model))).toMatch(/^model\.name: /);
  });

  it('stop the run with two owners, or one repository twice', () => {
    const { repositories } = JSON.parse(EXAMPLE);
    const and = (name: string) =>
      said(exampleWith('repositories', [...repositories, { ...repositories[0], name }]));
    expect(and('other/shop')).toMatch(/^repositories\[1\]\.name: .*same owner/);
    expect(and('Example/Shop')).toMatch(/^repositories\[1\]\.name: .*already/);
    expect(said(exampleWith('repositories.0.reads.0.name', 'other/prices'))).toMatch(
      /^repositories\[0\]\.reads\[0\]\.name: .*same owner/,
    );
  });

  it.each(['', '{', '[]', 'null'])('stop the run when they are %j', json => {
    expect(said(json)).toMatch(/^the settings: /);
  });
});
