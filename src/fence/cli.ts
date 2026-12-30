// node src/fence/cli.ts <workspace> <output file> <command> [arguments]
// The credential comes from ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildImages, runInFence, summaryOf, type RunOptions } from './run.ts';

function credential(): RunOptions['credential'] {
  const key = process.env.ANTHROPIC_API_KEY;
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  if (key && token) throw new Error('set an API key or a subscription token, not both');
  if (key) return { kind: 'api-key', value: key };
  if (token) return { kind: 'subscription', value: token };
  throw new Error('set ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN');
}

const [workspace, output, ...command] = process.argv.slice(2);
if (!workspace || !output || command.length === 0)
  throw new Error('usage: cli.ts <workspace> <output file> <command> [arguments]');

const result = await runInFence({
  workspace: resolve(workspace),
  output: resolve(output),
  command,
  credential: credential(),
  minutes: 20,
  images: await buildImages(),
});
for (const entry of result.entries) process.stdout.write(`${JSON.stringify(entry)}\n`);
const summary = summaryOf(result);
process.stdout.write(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exitCode = result.outcome === 'finished' ? result.exitCode : 1;
