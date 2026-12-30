// Runs in the gatekeeper's container. The address below is the only one it connects to.
import { chmodSync } from 'node:fs';
import { createGatekeeper, type Credential } from './gatekeeper.ts';

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const kind = need('FENCE_CREDENTIAL_KIND');
if (kind !== 'api-key' && kind !== 'subscription') throw new Error('unknown kind of credential');
const limit = Number(need('FENCE_LIMIT'));
if (!Number.isInteger(limit) || limit < 1) throw new Error('FENCE_LIMIT is not a whole number');

const credential: Credential = {
  kind,
  inBox: need('FENCE_IN_BOX'),
  real: need('FENCE_REAL'),
};
const socket = need('FENCE_SOCKET');
createGatekeeper({
  credential,
  limit,
  checkSecret: need('FENCE_CHECK_SECRET'),
  upstream: { protocol: 'https:', host: 'api.anthropic.com', port: 443 },
  log: entry => process.stdout.write(`${JSON.stringify(entry)}\n`),
}).listen(socket, () => {
  chmodSync(socket, 0o666);
});
process.on('SIGTERM', () => process.exit(0));
