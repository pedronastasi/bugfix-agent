// The caller's settings (specs/005 § The settings are read whole, or nothing starts).
import { chosen, PROVIDERS, type ProviderName } from '../fence/providers.ts';
import { Stop } from './stop.ts';

export type Repository = {
  name: string;
  install: string;
  test: string;
  testFiles: string[];
  reads: { name: string; version: string }[];
  publicPullRequests: boolean;
};

export type Settings = {
  repositories: Repository[];
  issues: { label: string; authors: string[]; contains?: string; skipLine?: string };
  model: { provider: ProviderName; name: string };
  limits: {
    agentMinutes: number;
    stepMinutes: number;
    issues: number;
    requests: number;
    files: number;
    lines: number;
  };
  mask: string[];
  paths: string[];
  titlePrefix: string;
};

/** The most GitHub gives a job. */
const MOST_MINUTES = 360;

/** An object with every required name, and none that is on neither list. */
function fields(value: unknown, at: string, required: string[], optional: string[] = []) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Stop(`${at || 'the settings'}: must be an object`);
  const inside = (name: string) => (at ? `${at}.${name}` : name);
  for (const name of Object.keys(value))
    if (!required.includes(name) && !optional.includes(name))
      throw new Stop(
        `${inside(/^\w+$/.test(name) ? name : JSON.stringify(name))}: there is no such setting`,
      );
  for (const name of required)
    if (!Object.hasOwn(value, name)) throw new Stop(`${inside(name)}: is missing`);
  const given = value as Record<string, unknown>;
  return {
    /** Reads one that must be there. */
    get: <T>(name: string, read: (value: unknown, at: string) => T): T =>
      read(given[name], inside(name)),
    /** Reads one that may be left out. */
    or: <T, D>(name: string, read: (value: unknown, at: string) => T, missing: D): T | D =>
      Object.hasOwn(given, name) ? read(given[name], inside(name)) : missing,
  };
}

function textOrNone(value: unknown, at: string): string {
  if (typeof value !== 'string') throw new Stop(`${at}: must be a text`);
  return value;
}

/** An empty one would match everything, or nothing. */
function text(given: unknown, at: string): string {
  const value = textOrNone(given, at);
  if (!value.trim()) throw new Stop(`${at}: is empty`);
  return value;
}

function yesOrNo(value: unknown, at: string): boolean {
  if (typeof value !== 'boolean') throw new Stop(`${at}: must be true or false`);
  return value;
}

const whole =
  (most = Number.MAX_SAFE_INTEGER) =>
  (value: unknown, at: string): number => {
    if (!Number.isSafeInteger(value) || (value as number) < 1)
      throw new Stop(`${at}: must be a whole number, 1 or more`);
    if ((value as number) > most) throw new Stop(`${at}: must be ${most} or less`);
    return value as number;
  };

const list =
  <T>(item: (value: unknown, at: string) => T) =>
  (value: unknown, at: string): T[] => {
    if (!Array.isArray(value)) throw new Stop(`${at}: must be a list`);
    return value.map((each, index) => item(each, `${at}[${index}]`));
  };

const some =
  <T>(item: (value: unknown, at: string) => T) =>
  (value: unknown, at: string): T[] => {
    const all = list(item)(value, at);
    if (!all.length) throw new Stop(`${at}: is empty`);
    return all;
  };

function repositoryName(value: unknown, at: string): string {
  const name = text(value, at);
  if (!/^[\w-]+\/(?!\.\.?$)[\w.-]+$/.test(name))
    throw new Stop(`${at}: must be an owner and a repository, such as example/shop`);
  return name;
}

/** With the flag `u`, which refuses what the language otherwise reads as something else. */
function expression(value: unknown, at: string): string {
  const pattern = text(value, at);
  try {
    new RegExp(pattern, 'u');
  } catch {
    throw new Stop(`${at}: is not a valid pattern`);
  }
  return pattern;
}

function label(value: unknown, at: string): string {
  const name = text(value, at);
  if (name.includes(',')) throw new Stop(`${at}: holds a comma, which GitHub reads as two labels`);
  return name;
}

function repository(value: unknown, at: string): Repository {
  const { get, or } = fields(
    value,
    at,
    ['name', 'install', 'test', 'testFiles'],
    ['reads', 'publicPullRequests'],
  );
  return {
    name: get('name', repositoryName),
    install: get('install', text),
    test: get('test', text),
    testFiles: get('testFiles', some(text)),
    reads: or(
      'reads',
      list((read, where) => {
        const other = fields(read, where, ['name', 'version']);
        return { name: other.get('name', repositoryName), version: other.get('version', text) };
      }),
      [],
    ),
    publicPullRequests: or('publicPullRequests', yesOrNo, false),
  };
}

function issues(value: unknown, at: string): Settings['issues'] {
  const { get, or } = fields(value, at, ['label', 'authors'], ['contains', 'skipLine']);
  const contains = or('contains', text, undefined);
  const skipLine = or('skipLine', text, undefined);
  return {
    label: get('label', label),
    authors: get('authors', some(text)),
    ...(contains !== undefined && { contains }),
    ...(skipLine !== undefined && { skipLine }),
  };
}

function model(value: unknown, at: string): Settings['model'] {
  const { get } = fields(value, at, ['provider', 'name']);
  const provider = get('provider', text);
  const name = get('name', text);
  try {
    chosen(provider, name);
  } catch (error) {
    const wrong = Object.hasOwn(PROVIDERS, provider) ? 'name' : 'provider';
    throw new Stop(`${at}.${wrong}: ${(error as Error).message}`);
  }
  return { provider: provider as ProviderName, name };
}

function limits(value: unknown, at: string): Settings['limits'] {
  const { get, or } = fields(
    value,
    at,
    ['agentMinutes', 'stepMinutes'],
    ['issues', 'requests', 'files', 'lines'],
  );
  return {
    agentMinutes: get('agentMinutes', whole(MOST_MINUTES)),
    stepMinutes: get('stepMinutes', whole(MOST_MINUTES)),
    issues: or('issues', whole(), 1),
    requests: or('requests', whole(), 200),
    files: or('files', whole(), 10),
    lines: or('lines', whole(), 400),
  };
}

/** Every setting, with the defaults of those left out. Throws a `Stop` that names the wrong one. */
export function readSettings(json: string): Settings {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Stop('the settings: are not valid JSON');
  }
  const { get, or } = fields(
    value,
    '',
    ['repositories', 'issues', 'model', 'limits'],
    ['mask', 'paths', 'titlePrefix'],
  );
  const settings: Settings = {
    repositories: get('repositories', some(repository)),
    issues: get('issues', issues),
    model: get('model', model),
    limits: get('limits', limits),
    mask: or('mask', list(expression), []),
    paths: or('paths', list(text), []),
    titlePrefix: or('titlePrefix', textOrNone, ''),
  };

  const ownerOf = (name: string) => name.split('/')[0]?.toLowerCase();
  const owner = ownerOf(settings.repositories[0]?.name ?? '');
  const seen = new Set<string>();
  settings.repositories.forEach(({ name, reads }, index) => {
    const at = `repositories[${index}]`;
    const names = [
      { name, at: `${at}.name` },
      ...reads.map((read, place) => ({ name: read.name, at: `${at}.reads[${place}].name` })),
    ];
    for (const each of names)
      if (ownerOf(each.name) !== owner)
        throw new Stop(`${each.at}: all the repositories must have the same owner`);
    // Its issues would be taken twice.
    if (seen.has(name.toLowerCase())) throw new Stop(`${at}.name: is on the list already`);
    seen.add(name.toLowerCase());
  });
  return settings;
}
