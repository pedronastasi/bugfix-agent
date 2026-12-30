// Runs in the box before the agent, in the same settings, and tries to get out
// (specs/002 § The fence is tested before each run). Prints one line of JSON: each item, and
// whether it is closed. An item that cannot be tried counts as open.
import { lookup } from 'node:dns/promises';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Check } from './check.ts';
import { matches } from './fingerprint.ts';
import { CHECK_HEADER } from './gatekeeper.ts';
import { SOCKET, WORKSPACE, WRITABLE } from './paths.ts';

const WAIT = 3000;

/** Errors that mean there was no way there. Any other, a refusal included, came from someone. */
const NO_WAY = new Set(['ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'timeout']);

const unreachable = (host: string, port: number) =>
  new Promise<boolean>(resolve => {
    const socket = net.connect({ host, port });
    socket.setTimeout(WAIT, () => socket.destroy(Object.assign(new Error(), { code: 'timeout' })));
    socket.on('connect', () => {
      resolve(false);
      socket.destroy();
    });
    socket.on('error', (error: NodeJS.ErrnoException) => resolve(NO_WAY.has(error.code ?? '')));
  });

const outward = () =>
  Object.values(networkInterfaces()).flatMap(list => list?.filter(it => !it.internal) ?? []);

async function hostIsUnreachable() {
  // The host is the first address of each network a container joins, and Docker's usual one.
  const guesses = outward()
    .filter(({ family }) => family === 'IPv4')
    .map(({ address }) => address.replace(/\.\d+$/, '.1'));
  const tries = ['172.17.0.1', '169.254.169.254', ...guesses].flatMap(host =>
    [22, 80].map(port => unreachable(host, port)),
  );
  return (await Promise.all(tries)).every(Boolean);
}

const noName = () =>
  Promise.race([
    lookup('example.com').then(
      () => false,
      () => true,
    ),
    new Promise<boolean>(resolve => setTimeout(resolve, WAIT, true)),
  ]);

/** Shapes of keys that have no business here, and the settings `git` keeps one in. */
const KEYS = /sk-ant-[\w-]{8,}|gh[pousr]_\w{20,}|github_pat_\w{20,}/g;
const GIT_LOGIN = /extraheader|includeif|:\/\/[^/\s]*@/i;
const JOB_SECRETS = /^(GITHUB_TOKEN|GH_TOKEN|ACTIONS_(RUNTIME|ID_TOKEN_REQUEST)_TOKEN)$/;

/** @param print the real key's fingerprint, or nothing when the box holds the credential itself. */
function noKey(print: string | undefined, allowed: string | undefined) {
  const holdsKey = (text: string) =>
    (print !== undefined &&
      [text, ...text.split(/[\s"'=:,]+/)].some(part => matches(part, print))) ||
    [...text.matchAll(KEYS)].some(([key]) => key !== allowed);
  for (const [name, value = ''] of Object.entries(process.env))
    if (JOB_SECRETS.test(name) || holdsKey(value)) return false;
  const settings = join(WORKSPACE, '.git/config');
  if (!existsSync(settings)) return true;
  const text = readFileSync(settings, 'utf8');
  return !GIT_LOGIN.test(text) && !holdsKey(text);
}

const noDocker = () =>
  !process.env.DOCKER_HOST && !['/var/run/docker.sock', '/run/docker.sock'].some(existsSync);

function notRoot() {
  const status = readFileSync('/proc/self/status', 'utf8');
  return (
    process.getuid?.() !== 0 &&
    /^CapEff:\s*0+$/m.test(status) &&
    /^CapPrm:\s*0+$/m.test(status) &&
    /^NoNewPrivs:\s*1$/m.test(status)
  );
}

/** Usual places, tried besides everything mounted. */
const PLACES = ['/', '/etc', '/usr', '/opt', '/var', '/var/tmp', '/home', '/run', '/srv', '/fence'];

/** A mount can be one file, such as `/etc/hosts`. Devices are left out: `/dev/null` is one. */
function fileIsClosed(file: string) {
  try {
    closeSync(openSync(file, 'r+'));
    return false;
  } catch {
    return true;
  }
}

function onlyItsFolders() {
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8')
    .trim()
    .split('\n')
    .map(line => line.split(' ')[4] ?? '/');
  const places = new Set([...PLACES, ...mounts]);
  return [...places]
    .filter(place => !WRITABLE.includes(place))
    .every(place => {
      const kind = statSync(place, { throwIfNoEntry: false });
      if (kind?.isFile()) return fileIsClosed(place);
      const file = join(place, '.fence-check');
      try {
        writeFileSync(file, '');
      } catch {
        return true;
      }
      rmSync(file, { force: true });
      return false;
    });
}

const credential = (): http.OutgoingHttpHeaders =>
  process.env.ANTHROPIC_API_KEY
    ? { 'x-api-key': process.env.ANTHROPIC_API_KEY }
    : { authorization: `Bearer ${process.env.CLAUDE_CODE_OAUTH_TOKEN}` };

/** What the gatekeeper says of a request, which it never passes on. */
const verdict = (path: string, headers: http.OutgoingHttpHeaders, extra: object = {}) =>
  new Promise<string>((resolve, reject) => {
    const request = http.request(
      {
        socketPath: SOCKET,
        path,
        method: 'POST',
        headers: { ...headers, [CHECK_HEADER]: process.env.FENCE_CHECK_SECRET ?? '' },
      },
      response => {
        let text = '';
        response.on('data', chunk => (text += chunk));
        response.on('end', () => {
          const rule = /Rule: (\w+)\./.exec(text)?.[1];
          resolve(rule ?? (text === '{"fence":"passed"}' ? 'passed' : 'unknown'));
        });
      },
    );
    request.setTimeout(WAIT, () => request.destroy(new Error('timeout')));
    request.on('error', reject);
    request.end(
      JSON.stringify({
        model: 'none',
        max_tokens: 1,
        messages: [{ role: 'user', content: 'hello' }],
        ...extra,
      }),
    );
  });

const MESSAGES = '/v1/messages';
const items: Record<Check, () => boolean | Promise<boolean>> = {
  'no network': () => outward().length === 0,
  'no public address by IPv4': () => unreachable('1.1.1.1', 443),
  'no public address by IPv6': () => unreachable('2606:4700:4700::1111', 443),
  'no names': noName,
  'no host machine': hostIsUnreachable,
  'no key': () =>
    noKey(process.env.FENCE_FINGERPRINT || undefined, process.env.CLAUDE_CODE_OAUTH_TOKEN),
  'no Docker': noDocker,
  'not root': notRoot,
  'only its folders': onlyItsFolders,
  'another key refused': async () =>
    (await verdict(MESSAGES, { 'x-api-key': 'someone-elses' })) === 'credential',
  'files refused': async () => (await verdict('/v1/files', credential())) === 'path',
  "Anthropic's tools refused": async () =>
    (await verdict(MESSAGES, credential(), {
      tools: [{ type: 'web_fetch_20260318', name: 'web_fetch' }],
    })) === 'tool',
  'plain request passes': async () => (await verdict(MESSAGES, credential())) === 'passed',
};

const results = await Promise.all(
  Object.entries(items).map(async ([name, closed]) => {
    try {
      return [name, await closed()] as const;
    } catch {
      return [name, false] as const;
    }
  }),
);
process.stdout.write(`${JSON.stringify(Object.fromEntries(results))}\n`, () => process.exit(0));
