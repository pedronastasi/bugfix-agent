// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { expect, it } from 'vitest';
import { fingerprint, matches } from '../../src/fence/fingerprint.ts';

it('finds a key by a fingerprint that does not hold it (specs/002 V2)', () => {
  const print = fingerprint('invented-key');
  expect(print).not.toContain('invented-key');
  expect(matches('invented-key', print)).toBe(true);
  expect(matches('another-key', print)).toBe(false);
  expect(fingerprint('invented-key')).not.toBe(print);
});
