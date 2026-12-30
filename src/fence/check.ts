// What the check before each run must answer, and how its answer is read: from outside the box.
export const CHECKS = [
  'no network',
  'no public address by IPv4',
  'no public address by IPv6',
  'no names',
  'no host machine',
  'no key',
  'no Docker',
  'not root',
  'only its folders',
  'another key refused',
  'files refused',
  'another model refused',
  "the provider's tools refused",
  'plain request passes',
] as const;

export type Check = (typeof CHECKS)[number];

/** The items that are not proven closed. No answer, or one that cannot be read, is all of them. */
export function openItems(output: string): Check[] {
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    return [...CHECKS];
  }
  if (typeof answer !== 'object' || answer === null) return [...CHECKS];
  return CHECKS.filter(item => (answer as Record<string, unknown>)[item] !== true);
}
