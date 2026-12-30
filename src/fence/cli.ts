// node src/fence/cli.ts <workspace> <output file> <prompt file>
// Runs Pi in the fence. The settings come from FENCE_PROVIDER and FENCE_MODEL, and the API key from
// FENCE_API_KEY.
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { piCommand } from './pi.ts';
import { chosen, type ProviderName } from './providers.ts';
import { buildImages, runInFence, summaryOf } from './run.ts';

const { FENCE_PROVIDER = '', FENCE_MODEL: model = '', FENCE_API_KEY: key } = process.env;
chosen(FENCE_PROVIDER, model);
const provider = FENCE_PROVIDER as ProviderName;
if (!key) throw new Error('set FENCE_API_KEY');

const [workspace, output, prompt] = process.argv.slice(2);
if (!workspace || !output || !prompt)
  throw new Error('usage: cli.ts <workspace> <output file> <prompt file>');

const result = await runInFence({
  workspace: resolve(workspace),
  output: resolve(output),
  command: piCommand(provider, model, readFileSync(prompt, 'utf8')),
  provider,
  model,
  key,
  minutes: 20,
  images: await buildImages(),
});
for (const entry of result.entries) process.stdout.write(`${JSON.stringify(entry)}\n`);
const summary = summaryOf(result);
process.stdout.write(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exitCode = result.outcome === 'finished' ? result.exitCode : 1;
