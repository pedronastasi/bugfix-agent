// Runs first in the box: gives the command an address to call, which only copies bytes to the
// gatekeeper's socket. Nothing depends on it (specs/002 § The box has no network).
import { spawn } from 'node:child_process';
import net from 'node:net';
import { RELAY_PORT, SOCKET } from './paths.ts';

const relay = net.createServer(inside => {
  const outside = net.connect(SOCKET);
  inside.on('error', () => outside.destroy());
  outside.on('error', () => inside.destroy());
  inside.pipe(outside).pipe(inside);
});

relay.listen(RELAY_PORT, '127.0.0.1', () => {
  const [command, ...args] = process.argv.slice(2);
  if (!command) throw new Error('no command');
  const child = spawn(command, args, { stdio: 'inherit' });
  child.on('error', () => process.exit(127));
  child.on('exit', code => process.exit(code ?? 1));
});
