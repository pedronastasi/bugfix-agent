// node src/pick/cli.ts <settings file> <output folder>
// Chooses the issues of a run (specs/005). The settings file is `.github/bugfix-agent.json`, from the
// default branch of the caller's repository. The rest comes from the environment:
//   PICK_APP_KEY_SET, PICK_MODEL_KEY_SET  `true` or `false`: whether the caller set each secret
//   PICK_TOKEN                            the App's token: read pull requests, write issues
//   PICK_APP                              the App's slug
//   PICK_REPOSITORY, PICK_ISSUE           by hand only: the one issue to take
//   GITHUB_REPOSITORY, GITHUB_API_URL     set by GitHub
// In the output folder, `picked.json` may be trusted. The file it names for each issue may not.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGithub } from './github.ts';
import { pick, type Picked } from './pick.ts';
import { readSettings, type Settings } from './settings.ts';
import { Stop } from './stop.ts';

const [settingsFile, output] = process.argv.slice(2);
if (!settingsFile || !output) throw new Error('usage: cli.ts <settings file> <output folder>');

const write = (name: string, value: unknown) =>
  writeFileSync(join(output, name), `${JSON.stringify(value, null, 2)}\n`);
const writePicked = (settings: Settings | null, taken: object[]) =>
  write('picked.json', { settings, taken });

/** Only words of ours, names from the settings and numbers. */
function say(lines: string[]) {
  const summary = `### The issues\n\n${lines.map(line => `- ${line}\n`).join('')}`;
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

const given = (name: string) => process.env[name]?.trim() ?? '';
const need = (name: string, form = /./) => {
  const value = given(name);
  if (!form.test(value)) throw new Stop(`${name} is not set, or is not valid`);
  return value;
};

function namedByHand() {
  if (!given('PICK_REPOSITORY') && !given('PICK_ISSUE')) return {};
  return {
    byHand: {
      repository: need('PICK_REPOSITORY'),
      number: Number(need('PICK_ISSUE', /^[1-9]\d{0,14}$/)),
    },
  };
}

function readFile(path: string) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Stop('the settings file cannot be read');
  }
}

function report({ looked, taken, left }: Picked) {
  say([
    `Issues looked at: ${looked}`,
    ...taken.map(
      ({ trusted }) => `Taken: ${trusted.repository}#${trusted.number}, try ${trusted.try}`,
    ),
    ...left.map(({ repository, number, why }) => `Left: ${repository}#${number}, since ${why}`),
  ]);
}

async function run() {
  const secrets = ['PICK_APP_KEY_SET', 'PICK_MODEL_KEY_SET'].map(name =>
    need(name, /^(true|false)$/),
  );
  if (secrets.includes('false')) {
    say(['Nothing was done, since a secret is not set']);
    return;
  }
  const settings = readSettings(readFile(settingsFile as string));
  const picked = await pick({
    settings,
    github: createGithub({
      url: given('GITHUB_API_URL') || 'https://api.github.com',
      token: need('PICK_TOKEN'),
    }),
    app: need('PICK_APP', /^[\w-]+$/),
    caller: need('GITHUB_REPOSITORY'),
    ...namedByHand(),
  });
  const taken = picked.taken.map(({ trusted, untrusted }) => {
    const file = `untrusted-${trusted.repository.split('/')[1]}-${trusted.number}.json`;
    write(file, untrusted);
    return { ...trusted, file };
  });
  // Last, so that a job that fails passes on no issue.
  writePicked(settings, taken);
  report(picked);
}

mkdirSync(output, { recursive: true });
writePicked(null, []);
try {
  await run();
} catch (error) {
  // Any other error could quote a text from an issue.
  say([`Stopped: ${error instanceof Stop ? error.message : 'something unexpected failed'}`]);
  process.exitCode = 1;
}
