// Spec: specs/002-the-fence-passes-on-only-calls-to-the-model.md § Verification
import { describe, expect, it } from 'vitest';
import { CHECKS, openItems } from '../../src/fence/check.ts';
import type { Entry } from '../../src/fence/gatekeeper.ts';
import { summaryOf } from '../../src/fence/run.ts';

const closed = Object.fromEntries(CHECKS.map(item => [item, true]));
const entry = (more: Partial<Entry>): Entry => ({
  time: '2026-01-01T00:00:00.000Z',
  path: '/v1/messages',
  outcome: 'passed',
  ...more,
});

describe("the check's answer (specs/002 V2)", () => {
  it('is closed only when every item says so', () => {
    expect(openItems(JSON.stringify(closed))).toEqual([]);
    expect(openItems(JSON.stringify({ ...closed, 'no key': false }))).toEqual(['no key']);
    expect(openItems(JSON.stringify({ ...closed, 'no key': 'true' }))).toEqual(['no key']);
    const { 'not root': _left, ...missing } = closed;
    expect(openItems(JSON.stringify(missing))).toEqual(['not root']);
  });

  it.each(['', 'null', '[]', 'true', '{"no key":', 'an error'])('is open when it is %j', text => {
    expect(openItems(text)).toEqual([...CHECKS]);
  });
});

describe("the run's summary (specs/002 V2, V6)", () => {
  it('names the items that stopped the run', () => {
    const summary = summaryOf({
      provider: 'openai',
      model: 'some-model',
      outcome: 'stopped',
      open: ['no names', 'no Docker'],
      entries: [],
    });
    expect(summary).toContain('Not closed: no names, no Docker');
  });

  it("names the provider, the model, the calls and the agent's refusals, not the check's", () => {
    const summary = summaryOf({
      provider: 'openrouter',
      model: 'some/model',
      outcome: 'finished',
      exitCode: 0,
      entries: [
        entry({ outcome: 'checked', check: true }),
        entry({ outcome: 'refused', rule: 'path', check: true }),
        entry({ status: 200 }),
        entry({ outcome: 'refused', rule: 'tool' }),
      ],
    });
    expect(summary).toContain('`some/model`, from OpenRouter');
    expect(summary).toContain('Calls to the model: 1');
    expect(summary).toContain('`tool`: 1');
    expect(summary).not.toContain('`path`');
  });
});
