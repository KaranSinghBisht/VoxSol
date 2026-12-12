import { MAX_EXCLUDE_NAMES } from './constants';

/**
 * Names to leave out of the next build, after a simulation failed.
 * Two retries, so three builds. Null when another try would repeat the
 * same names, or the two retries are already used.
 */
export function excludedNext(
  venues: readonly string[],
  excluded: readonly string[],
  retriesDone: number,
): readonly string[] | null {
  if (retriesDone >= 2) return null;
  const next = [...excluded];
  for (const name of venues) {
    if (next.length >= MAX_EXCLUDE_NAMES) break;
    if (!next.includes(name)) next.push(name);
  }
  return next.length === excluded.length ? null : next;
}
