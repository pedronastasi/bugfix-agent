// node src/check/cli.ts <checkout of the default branch> <patch file> <answer file>
// Proves a change (specs/003). The settings come from CHECK_INSTALL, CHECK_TEST, CHECK_TEST_FILES
// (one pattern in each line) and CHECK_MINUTES. Ends with 0 only if the fix is proved.
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildImage } from './docker.ts';
import { NOT_FINISHED, prove, type Proof } from './prove.ts';

const [base, patch, answer] = process.argv.slice(2);
if (!base || !patch || !answer)
  throw new Error('usage: cli.ts <checkout> <patch file> <answer file>');

const write = (proof: Proof) => writeFileSync(answer, `${JSON.stringify(proof, null, 2)}\n`);
// First, so that a job killed half way leaves an answer that proves nothing.
write(NOT_FINISHED);
process.exitCode = 1;

const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`set ${name}`);
  return value;
};
const minutes = Number(need('CHECK_MINUTES'));
if (!(minutes > 0 && minutes <= 360)) throw new Error('CHECK_MINUTES is not a number of minutes');
const settings = {
  base: resolve(base),
  patch: resolve(patch),
  install: need('CHECK_INSTALL'),
  test: need('CHECK_TEST'),
  testFiles: need('CHECK_TEST_FILES')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean),
  minutes,
};

const proof = await prove({ ...settings, image: await buildImage() });
write(proof);

// Only words of ours: what the tests printed and the names in the change stay in the answer.
const said = proof.proved ? 'The fix is proved' : `Not proved: ${proof.reason}`;
const summary = `### The proof\n\n- ${said}\n${
  !proof.proved && proof.open ? `- Not closed: ${proof.open.join(', ')}\n` : ''
}- Existing tests edited: ${proof.editedTests.length}, deleted: ${proof.deletedTests.length}\n`;
process.stdout.write(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (proof.proved) process.exitCode = 0;
