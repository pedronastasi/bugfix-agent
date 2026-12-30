// Lets the check look for the real key without being told what it is. The salt is new in each run,
// so what the check gets is of no use elsewhere.
import { randomBytes, scryptSync } from 'node:crypto';

const hash = (secret: string, salt: string) =>
  scryptSync(secret, salt, 32, { cost: 4096 }).toString('hex');

export function fingerprint(secret: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${hash(secret, salt)}`;
}

export function matches(text: string, print: string): boolean {
  const [salt = '', expected] = print.split(':');
  return hash(text, salt) === expected;
}
