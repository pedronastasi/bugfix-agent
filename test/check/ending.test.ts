// Spec: specs/003-a-fix-is-proved-by-three-runs-of-the-tests.md § Verification
import { describe, expect, it } from 'vitest';
import { QUOTED, quote, readEnding } from '../../src/check/ending.ts';
import { openProbes, PROBES } from '../../src/check/probe.ts';

const state = (more: object = {}) =>
  JSON.stringify({ Status: 'exited', ExitCode: 0, OOMKilled: false, Error: '', ...more });

describe('how a container ended (specs/003 V5)', () => {
  it.each([
    [0, 'passed'],
    [1, 'failed'],
    [124, 'failed'],
    [125, 'not finished'],
    [126, 'not finished'],
    [127, 'not finished'],
    [137, 'not finished'],
    [255, 'not finished'],
    [-1, 'not finished'],
  ])('code %i is read as %s', (code, ending) => {
    expect(readEnding(state({ ExitCode: code }), false)).toEqual({ ending, code });
  });

  it.each([
    ['out of memory', state({ ExitCode: 1, OOMKilled: true })],
    ['still running', state({ Status: 'running' })],
    ['never started', state({ Status: 'created' })],
    ['with an error of Docker', state({ ExitCode: 1, Error: 'invented' })],
    ['without a code', JSON.stringify({ Status: 'exited' })],
    ['with a code that is a text', state({ ExitCode: '0' })],
    ['with no answer', ''],
    ['with an empty answer', 'null'],
    ['with half an answer', state().slice(0, 20)],
  ])('one %s is not finished', (_name, answer) => {
    expect(readEnding(answer, false).ending).toBe('not finished');
  });

  it.each([0, 1])('one out of time is not finished, whatever its code: %i', code => {
    expect(readEnding(state({ ExitCode: code }), true).ending).toBe('not finished');
  });
});

describe('what a run printed (specs/003 V1)', () => {
  it('is quoted from its end, without control characters', () => {
    const printed = `start${'x'.repeat(QUOTED)}\u001b[31m\tred\u001b[0m\r\n\u0007\u202Eend\u0000`;
    const quoted = quote(printed);
    expect(quoted).toMatch(/x\tred\nend$/);
    expect(quoted).not.toContain('start');
    expect(quoted.length).toBeLessThanOrEqual(QUOTED);
  });
});

describe('the answer of the probe (specs/003 V3)', () => {
  const all = Object.fromEntries(PROBES.map(item => [item, true]));

  it('closes an item only with a true', () => {
    expect(openProbes(JSON.stringify(all))).toEqual([]);
    for (const item of PROBES)
      for (const value of [false, 'true', undefined])
        expect(openProbes(JSON.stringify({ ...all, [item]: value }))).toEqual([item]);
  });

  it.each(['', 'null', '"yes"', '{'])('leaves all open when it is %j', output => {
    expect(openProbes(output)).toEqual([...PROBES]);
  });
});
