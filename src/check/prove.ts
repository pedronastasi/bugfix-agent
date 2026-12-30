// Proves that a change fixes something: three runs of the tests, each in a container of its own
// (specs/003).
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import { promisify } from 'node:util';
import { runContainer, type Ran } from './docker.ts';
import { quote } from './ending.ts';
import type { Changed, Inspection } from './patch.ts';
import { CODE, HOME, JOB, PATCH } from './paths.ts';
import { openProbes } from './probe.ts';

export type ProveOptions = {
  /** A checkout of the default branch. It is copied, and never written to. */
  base: string;
  /** The change, as a patch file. Nothing in it is trusted. */
  patch: string;
  install: string;
  test: string;
  /** Patterns of the files that are tests, such as `test/**`. */
  testFiles: string[];
  /** The limit of each step. */
  minutes: number;
  image: string;
};

/** Ways for a test to open the container. No setting reaches them. */
export type Seams = { box?: string[]; network?: string; probe?: string[] };

export type Reason =
  | 'the check did not finish'
  | 'the container is not closed'
  | 'the change does not apply'
  | 'the change has a rename'
  | 'the change has no test'
  | 'the change has only tests'
  | 'the installation failed'
  | 'the tests already failed'
  | 'the tests pass without the fix'
  | 'the tests fail with the fix'
  | 'a run did not finish';

/** How a run ended badly. `printed` is written by the code under test. */
export type Failure = { code: number | null; printed: string };

/** How far a change got. The last three are the runs of the tests. */
export type Step =
  | 'the start'
  | 'reading the change'
  | 'the installation'
  | 'as it is'
  | 'only the tests'
  | 'the whole change';

/** Existing tests the change touches. The names come from the change. */
type Touched = { editedTests: string[]; deletedTests: string[] };

type NotProved = Touched & {
  proved: false;
  reason: Reason;
  step: Step;
  failure?: Failure;
  open?: string[];
};

export type Proof = (Touched & { proved: true; failure: Failure }) | NotProved;

/** What is known before anything ran, and if nothing more is ever known. */
export const NOT_FINISHED: NotProved = {
  proved: false,
  reason: 'the check did not finish',
  step: 'the start',
  editedTests: [],
  deletedTests: [],
};

const SHORT_SECONDS = 120;

/** The files the second run gets, or why the change is refused before any run. */
export function sortChange(
  files: Changed[],
  patterns: string[],
): Touched & { tests: string[]; refused?: Reason } {
  const isTest = ({ path }: Changed) => patterns.some(pattern => matchesGlob(path, pattern));
  const tests = files.filter(isTest);
  const named = (change: Changed['change']) =>
    tests.filter(file => file.change === change).map(({ path }) => path);
  const sorted = {
    tests: tests.map(({ path }) => path),
    editedTests: named('edited'),
    deletedTests: named('deleted'),
  };
  if (tests.every(({ change }) => change === 'deleted'))
    return { ...sorted, refused: 'the change has no test' };
  if (tests.length === files.length) return { ...sorted, refused: 'the change has only tests' };
  return sorted;
}

const failureOf = ({ code, printed }: Ran): Failure => ({ code, printed: quote(printed) });

/** Its failure must not hide an answer: a test can leave a folder nobody can enter. */
function tidy(folder: string) {
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // The job's machine is thrown away.
  }
}

const run = promisify(execFile);

/** Copies a folder without opening its files, links and hard links as they are. */
async function copy(from: string, to: string) {
  try {
    await run('cp', ['-a', '--reflink=auto', `${from}/.`, to]);
  } catch {
    throw new Error('the code was not copied');
  }
}

function readInspection({ ending, stdout }: Ran): Inspection {
  try {
    if (ending === 'passed') return JSON.parse(stdout) as Inspection;
  } catch {
    // Its message would quote names from the change.
  }
  throw new Error('the change was not read');
}

export async function prove(options: ProveOptions, seams: Seams = {}): Promise<Proof> {
  const { base, patch, install, test, testFiles, image } = options;
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (!uid || gid === undefined) throw new Error('the check does not run as root');
  const seconds = options.minutes * 60;

  const folder = mkdtempSync(join(tmpdir(), 'check-'));
  /** The settings of every container but the installation's, which has a network. */
  const settings = (job: string) => [
    ...['--user', `${uid}:${gid}`, '--read-only', '--cap-drop', 'ALL'],
    ...['--security-opt', 'no-new-privileges', '--pids-limit', '4096'],
    ...['--tmpfs', '/tmp:rw,nosuid,nodev,mode=1777,size=2g'],
    ...['--mount', `type=bind,source=${job},target=${JOB}`],
    ...['--workdir', CODE, '--env', `HOME=${HOME}`, '--env', 'CI=true'],
  ];
  const closed = (job: string, more: string[], command: string[], limit = SHORT_SECONDS) =>
    runContainer(
      [
        ...[...settings(job), '--network', seams.network ?? 'none', ...more],
        ...[...(seams.box ?? []), image, ...command],
      ],
      limit,
    );
  const withPatch = ['--mount', `type=bind,source=${patch},target=${PATCH},readonly`];
  const newJob = (name: string) => {
    const job = join(folder, name);
    mkdirSync(join(job, 'code'), { recursive: true });
    mkdirSync(join(job, 'home'));
    return job;
  };

  try {
    // Never the caller's `.git`: it can hold a login.
    const installed = newJob('installed');
    await copy(base, join(installed, 'code'));
    rmSync(join(installed, 'code/.git'), { recursive: true, force: true });

    const looked = newJob('looked');
    const probe = await closed(looked, [], seams.probe ?? ['node', '/check/probe-main.ts']);
    const open = openProbes(probe.ending === 'passed' ? probe.stdout : '');
    if (open.length > 0) return { ...NOT_FINISHED, reason: 'the container is not closed', open };

    await copy(join(installed, 'code'), join(looked, 'code'));
    const inspection = readInspection(
      await closed(looked, withPatch, ['node', '/check/patch-main.ts', 'inspect']),
    );
    if (!inspection.applies)
      return {
        ...NOT_FINISHED,
        step: 'reading the change',
        reason: `the change ${inspection.why}`,
      };
    const { tests, refused, ...touched } = sortChange(inspection.files, testFiles);
    const no = (step: Step, reason: Reason, ran?: Ran): Proof => ({
      proved: false,
      reason,
      step,
      ...touched,
      ...(ran && { failure: failureOf(ran) }),
    });
    if (refused) return no('reading the change', refused);

    // The change is not in this container, which has a network.
    const installation = await runContainer(
      [...settings(installed), '--network', 'bridge', image, 'sh', '-c', install],
      seconds,
    );
    if (installation.ending !== 'passed')
      return no('the installation', 'the installation failed', installation);

    /** Runs the tests on a new copy, with the arguments of `apply`, or no change if there are none. */
    const runTests = async (name: string, apply?: string[]): Promise<Ran | 'not applied'> => {
      const job = join(folder, name);
      mkdirSync(job);
      await copy(installed, job);
      if (apply) {
        const command = ['node', '/check/patch-main.ts', 'apply', ...apply];
        // The installation may have written a file the change adds.
        if ((await closed(job, withPatch, command)).ending !== 'passed') return 'not applied';
      }
      const ran = await closed(job, [], ['sh', '-c', test], seconds);
      tidy(job);
      return ran;
    };

    const first = await runTests('first');
    if (first === 'not applied') return no('as it is', 'the change does not apply');
    if (first.ending === 'not finished') return no('as it is', 'a run did not finish', first);
    if (first.ending === 'failed') return no('as it is', 'the tests already failed', first);

    const second = await runTests('second', [JSON.stringify(tests)]);
    if (second === 'not applied') return no('only the tests', 'the change does not apply');
    if (second.ending === 'not finished')
      return no('only the tests', 'a run did not finish', second);
    if (second.ending === 'passed')
      return no('only the tests', 'the tests pass without the fix', second);

    const third = await runTests('third', []);
    if (third === 'not applied') return no('the whole change', 'the change does not apply');
    if (third.ending === 'not finished')
      return no('the whole change', 'a run did not finish', third);
    if (third.ending === 'failed')
      return no('the whole change', 'the tests fail with the fix', third);

    return { proved: true, failure: failureOf(second), ...touched };
  } finally {
    tidy(folder);
  }
}
