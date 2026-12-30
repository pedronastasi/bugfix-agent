// What the probe must answer before anything of the change is opened, and how it is read.
export const PROBES = [
  'no network',
  'no variable of the job',
  'not root',
  'no Docker',
  'a read-only filesystem',
] as const;

export type Probe = (typeof PROBES)[number];

/** The items not proven to hold. No answer, or one that cannot be read, is all of them. */
export function openProbes(output: string): Probe[] {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    return [...PROBES];
  }
  if (typeof answer !== 'object' || answer === null) return [...PROBES];
  return PROBES.filter(item => (answer as Record<string, unknown>)[item] !== true);
}
