// Runs in the gatekeeper's container.
import { chmodSync } from 'node:fs';
import { createGatekeeper } from './gatekeeper.ts';
import { chosen } from './providers.ts';

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const model = need('FENCE_MODEL');
const provider = chosen(need('FENCE_PROVIDER'), model);
const limit = Number(need('FENCE_LIMIT'));
if (!Number.isInteger(limit) || limit < 1) throw new Error('FENCE_LIMIT is not a whole number');

const socket = need('FENCE_SOCKET');
createGatekeeper({
  provider,
  model,
  key: { inBox: need('FENCE_IN_BOX'), real: need('FENCE_REAL') },
  limit,
  checkSecret: need('FENCE_CHECK_SECRET'),
  log: entry => process.stdout.write(`${JSON.stringify(entry)}\n`),
}).listen(socket, () => {
  chmodSync(socket, 0o666);
});
process.on('SIGTERM', () => process.exit(0));
