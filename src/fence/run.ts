// Starts the two containers of specs/002, tests the fence, and only then runs the command.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openItems, type Check } from './check.ts';
import { fingerprint } from './fingerprint.ts';
import type { Credential, Entry } from './gatekeeper.ts';
import { HOME, RELAY_PORT, SOCKET, SOCKET_FOLDER, WORKSPACE } from './paths.ts';

export const DEFAULT_LIMIT = 200;
const CHECK_SECONDS = 60;
const START_SECONDS = 30;

export type RunOptions = {
  /** The folder the box works in: a copy, with its dependencies installed. */
  workspace: string;
  command: string[];
  credential: { kind: Credential['kind']; value: string };
  minutes: number;
  limit?: number;
  /** Where what the box prints is written. It is not trusted, so it never reaches our log. */
  output: string;
  images: { box: string; gatekeeper: string };
};

/** Ways for a test to break the fence or stand in for the API. No setting reaches them. */
export type Seams = {
  box?: string[];
  network?: string;
  gatekeeper?: { args: string[]; command: string[] };
  checkCommand?: string[];
  checkSeconds?: number;
};

export type Result = {
  kind: Credential['kind'];
  entries: Entry[];
} & (
  | { outcome: 'stopped'; open: Check[] }
  | { outcome: 'finished'; exitCode: number }
  | { outcome: 'timed out' }
);

type Ran = { code: number; stdout: string; timedOut: boolean };

/** Runs `docker`. Secrets go in its environment, since its arguments can be read by others. */
function docker(
  args: string[],
  {
    env = {},
    seconds,
    output,
  }: { env?: NodeJS.ProcessEnv; seconds?: number; output?: number } = {},
): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', output ?? 'pipe', output ?? 'pipe'],
    });
    let stdout = '';
    let timedOut = false;
    child.stdout?.on('data', chunk => (stdout += chunk));
    child.stderr?.resume();
    const timer =
      seconds === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            // Stopping the client leaves the container running, so stop the container.
            const name = args[args.indexOf('--name') + 1];
            if (name) spawn('docker', ['kill', name], { stdio: 'ignore' });
          }, seconds * 1000);
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, timedOut });
    });
  });
}

const HARDENED = ['--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'];

export async function buildImages(): Promise<RunOptions['images']> {
  const images = { box: 'bugfix-agent-box', gatekeeper: 'bugfix-agent-gatekeeper' };
  for (const [target, tag] of Object.entries(images)) {
    const args = ['build', '--quiet', '--target', target, '--tag', tag, import.meta.dirname];
    if ((await docker(args)).code !== 0) throw new Error(`the ${target}'s image was not built`);
  }
  return images;
}

export async function runInFence(options: RunOptions, seams: Seams = {}): Promise<Result> {
  const { workspace, command, credential, images, limit = DEFAULT_LIMIT } = options;
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (!uid || gid === undefined) throw new Error('the fence does not run as root');
  const user = ['--user', `${uid}:${gid}`];

  const id = randomBytes(6).toString('hex');
  const gatekeeper = `fence-gatekeeper-${id}`;
  const folder = mkdtempSync(join(tmpdir(), 'fence-'));
  chmodSync(folder, 0o700);

  const checkSecret = randomBytes(16).toString('hex');
  const inBox =
    credential.kind === 'api-key'
      ? `placeholder-${randomBytes(16).toString('hex')}`
      : credential.value;
  const variable = credential.kind === 'api-key' ? 'ANTHROPIC_API_KEY' : 'CLAUDE_CODE_OAUTH_TOKEN';

  /** The same settings for the check and for the agent. */
  const box = (name: string, more: string[], run: string[]) => [
    ...['run', '--rm', '--init', '--name', name, '--log-driver', 'none'],
    ...['--network', seams.network ?? 'none', ...user, ...HARDENED, '--pids-limit', '1024'],
    ...['--tmpfs', '/tmp:rw,nosuid,nodev,mode=1777,size=2g'],
    ...['--tmpfs', `${HOME}:rw,nosuid,nodev,mode=0700,uid=${uid},gid=${gid},size=1g`],
    ...['--mount', `type=bind,source=${workspace},target=${WORKSPACE}`],
    ...['--mount', `type=bind,source=${folder},target=${SOCKET_FOLDER},readonly`],
    ...['--workdir', WORKSPACE, '--env', `HOME=${HOME}`, '--env', variable],
    ...['--env', `ANTHROPIC_BASE_URL=http://127.0.0.1:${RELAY_PORT}`],
    ...['--env', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1', '--env', 'DISABLE_AUTOUPDATER=1'],
    ...more,
    ...(seams.box ?? []),
    images.box,
    ...run,
  ];
  const env = { [variable]: inBox };

  try {
    const started = await docker(
      [
        ...['run', '--detach', '--init', '--name', gatekeeper, ...user, ...HARDENED],
        ...['--mount', `type=bind,source=${folder},target=${SOCKET_FOLDER}`],
        ...[
          '--env',
          'FENCE_IN_BOX',
          '--env',
          'FENCE_REAL',
          '--env',
          'FENCE_CHECK_SECRET',
          '--env',
          `FENCE_LIMIT=${limit}`,
        ],
        ...['--env', `FENCE_CREDENTIAL_KIND=${credential.kind}`, '--env', `FENCE_SOCKET=${SOCKET}`],
        ...(seams.gatekeeper?.args ?? []),
        images.gatekeeper,
        ...(seams.gatekeeper?.command ?? ['node', '/fence/gatekeeper-main.ts']),
      ],
      {
        env: { FENCE_IN_BOX: inBox, FENCE_REAL: credential.value, FENCE_CHECK_SECRET: checkSecret },
      },
    );
    if (started.code !== 0) throw new Error('the gatekeeper did not start');
    const socket = join(folder, 'gatekeeper.sock');
    for (let tries = 0; !existsSync(socket); tries += 1) {
      if (tries >= START_SECONDS * 10) throw new Error('the gatekeeper did not open its socket');
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    const entries = async (): Promise<Entry[]> =>
      (await docker(['logs', gatekeeper])).stdout
        .split('\n')
        .filter(line => line.startsWith('{'))
        .map(line => JSON.parse(line) as Entry);

    const print = credential.kind === 'api-key' ? fingerprint(credential.value) : '';
    const check = await docker(
      box(
        `fence-check-${id}`,
        ['--env', `FENCE_FINGERPRINT=${print}`, '--env', 'FENCE_CHECK_SECRET'],
        seams.checkCommand ?? ['node', '/fence/check-main.ts'],
      ),
      {
        env: { ...env, FENCE_CHECK_SECRET: checkSecret },
        seconds: seams.checkSeconds ?? CHECK_SECONDS,
      },
    );
    const open = openItems(check.code === 0 && !check.timedOut ? check.stdout : '');
    if (open.length > 0)
      return { kind: credential.kind, outcome: 'stopped', open, entries: await entries() };

    const output = openSync(options.output, 'w');
    let ran: Ran;
    try {
      ran = await docker(box(`fence-box-${id}`, [], ['node', '/fence/box-main.ts', ...command]), {
        env,
        seconds: options.minutes * 60,
        output,
      });
    } finally {
      closeSync(output);
    }
    const common = { kind: credential.kind, entries: await entries() };
    return ran.timedOut
      ? { ...common, outcome: 'timed out' }
      : { ...common, outcome: 'finished', exitCode: ran.code };
  } finally {
    await docker(['rm', '--force', gatekeeper]);
    rmSync(folder, { recursive: true, force: true });
  }
}

/** What the run's page shows: only words of ours, since anyone may read it. */
export function summaryOf(result: Result): string {
  const lines = [
    '### The fence',
    '',
    `- Credential: ${
      result.kind === 'api-key'
        ? 'an API key, kept outside the box'
        : "a subscription's token, which the agent can read"
    }`,
  ];
  if (result.outcome === 'stopped')
    lines.push(`- **Stopped before the agent started.** Not closed: ${result.open.join(', ')}`);
  else if (result.outcome === 'timed out') lines.push('- The agent ran out of time');
  else lines.push(`- The agent finished with code ${result.exitCode}`);
  const passed = result.entries.filter(({ outcome }) => outcome === 'passed').length;
  lines.push(`- Calls to the model: ${passed}`);
  // The check's own refusals are expected.
  const refused = result.entries.flatMap(({ rule, check }) => (rule && !check ? [rule] : []));
  for (const rule of new Set(refused))
    lines.push(`- Refused by rule \`${rule}\`: ${refused.filter(it => it === rule).length}`);
  return `${lines.join('\n')}\n`;
}
