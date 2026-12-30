// Runs in the same settings as the tests, before them (specs/003 § The change is code from a
// stranger). Prints one line of JSON: each item, and whether it holds.
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import type { Probe } from './probe.ts';

/** Ours, and those of the image and of Docker. Anything else may be the job's. */
const KNOWN = new Set([
  ...['HOME', 'CI', 'PATH', 'HOSTNAME', 'PWD'],
  ...['NODE_VERSION', 'YARN_VERSION'],
]);

function notRoot() {
  const status = readFileSync('/proc/self/status', 'utf8');
  return (
    process.getuid?.() !== 0 &&
    /^CapEff:\s*0+$/m.test(status) &&
    /^CapPrm:\s*0+$/m.test(status) &&
    /^NoNewPrivs:\s*1$/m.test(status)
  );
}

/** Asked of the mount, since a user who is not root could not write there anyway. */
function readOnly() {
  const roots = readFileSync('/proc/self/mountinfo', 'utf8')
    .split('\n')
    .map(line => line.split(' '))
    .filter(fields => fields[4] === '/');
  return roots.length > 0 && roots.every(fields => fields[5]?.split(',').includes('ro'));
}

const items: Record<Probe, () => boolean> = {
  'no network': () =>
    Object.values(networkInterfaces()).every(list => list?.every(it => it.internal)),
  'no variable of the job': () => Object.keys(process.env).every(name => KNOWN.has(name)),
  'not root': notRoot,
  'no Docker': () => !['/var/run/docker.sock', '/run/docker.sock'].some(existsSync),
  'a read-only filesystem': readOnly,
};

const results = Object.entries(items).map(([name, holds]) => {
  try {
    return [name, holds()] as const;
  } catch {
    return [name, false] as const;
  }
});
process.stdout.write(`${JSON.stringify(Object.fromEntries(results))}\n`);
