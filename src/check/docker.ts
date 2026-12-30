// Runs one container to its end and asks Docker how it ended.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readEnding, type Ending } from './ending.ts';

/** How much of what a container prints is kept: it could print without end. */
const KEPT = 16 * 1024 * 1024;
const KILL_SECONDS = 30;

type Spawned = { code: number | null; stdout: string; printed: string; timedOut: boolean };

function docker(args: string[], seconds?: number, name?: string): Promise<Spawned> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let printed = '';
    let timedOut = false;
    const keep = (text: string, chunk: string) => (text + chunk).slice(-KEPT);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = keep(stdout, chunk);
      printed = keep(printed, chunk);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      printed = keep(printed, chunk);
    });
    const timers: NodeJS.Timeout[] = [];
    if (seconds !== undefined && name !== undefined)
      timers.push(
        setTimeout(() => {
          timedOut = true;
          // Stopping the client leaves the container running, so stop the container.
          spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {});
          timers.push(setTimeout(() => child.kill('SIGKILL'), KILL_SECONDS * 1000));
        }, seconds * 1000),
      );
    const clear = () => timers.forEach(timer => clearTimeout(timer));
    child.on('error', error => {
      clear();
      reject(error);
    });
    child.on('close', code => {
      clear();
      resolve({ code, stdout, printed, timedOut });
    });
  });
}

export type Ran = Ending & { stdout: string; printed: string };

/** @param args Docker's options, the image and the command. */
export async function runContainer(args: string[], seconds: number): Promise<Ran> {
  const name = `check-${randomBytes(6).toString('hex')}`;
  try {
    const { stdout, printed, timedOut } = await docker(
      ['run', '--init', '--name', name, '--log-driver', 'none', ...args],
      seconds,
      name,
    );
    const state = await docker(['inspect', '--format', '{{json .State}}', name]);
    return { ...readEnding(state.code === 0 ? state.stdout : '', timedOut), stdout, printed };
  } finally {
    await docker(['rm', '--force', name]);
  }
}

const IMAGE = 'bugfix-agent-check';

export async function buildImage(): Promise<string> {
  const { code } = await docker(['build', '--quiet', '--tag', IMAGE, import.meta.dirname]);
  if (code !== 0) throw new Error("the check's image was not built");
  return IMAGE;
}
