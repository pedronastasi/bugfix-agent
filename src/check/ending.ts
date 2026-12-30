// How a container ended, as Docker tells it: what the code under test printed decides nothing
// (specs/003 § The result is read from outside).
import { stripVTControlCharacters } from 'node:util';

export type Ending = { ending: 'passed' | 'failed' | 'not finished'; code: number | null };

/** Docker and the shell use the codes above it, for what could not start or was killed. */
const LAST_FAILURE = 124;

/** @param state what `docker inspect` prints of the container's `.State`, as JSON. */
export function readEnding(state: string, timedOut: boolean): Ending {
  let answer: unknown;
  try {
    answer = JSON.parse(state);
  } catch {
    return { ending: 'not finished', code: null };
  }
  const { Status, ExitCode, OOMKilled, Error } = (answer ?? {}) as Record<string, unknown>;
  if (typeof ExitCode !== 'number' || !Number.isInteger(ExitCode))
    return { ending: 'not finished', code: null };
  const whole = !timedOut && Status === 'exited' && OOMKilled === false && Error === '';
  if (!whole || ExitCode < 0 || ExitCode > LAST_FAILURE)
    return { ending: 'not finished', code: ExitCode };
  return { ending: ExitCode === 0 ? 'passed' : 'failed', code: ExitCode };
}

export const QUOTED = 4000;

/** The end of what a run printed, without what could move a cursor or hide text. */
export const quote = (printed: string): string =>
  stripVTControlCharacters(printed)
    .slice(-QUOTED)
    .replace(/[^\P{C}\n\t]/gu, '');
