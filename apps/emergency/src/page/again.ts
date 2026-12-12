import type { Found } from '../flow/find';
import type { Phase } from './model';

/** Look again during a follow leaves the signature on screen until it settles. */
export function lookAgain(phase: Phase): 'keep' | 'search' {
  return phase.kind === 'following' ? 'keep' : 'search';
}

/** Look again during a follow runs a Find without dropping the signature. */
export function findsWhileFollowing(phase: Phase): boolean {
  return phase.kind === 'following';
}

export interface AlongsideModel {
  readonly found: Found | null;
  readonly node: string;
  readonly phase: Phase;
}

export type AlongsideResult =
  { readonly found: Found; readonly node: string } | { readonly code: string };

/**
 * Applies a Find that finished while a signature was still being followed.
 * A refusal leaves the signature up. A follow that already settled is left alone.
 */
export function applyAlongsideFind(
  model: AlongsideModel,
  result: AlongsideResult,
  signature: string,
): AlongsideModel {
  if (model.phase.kind !== 'following' || model.phase.signature !== signature) return model;
  if ('code' in result) return model;
  return { found: result.found, node: result.node, phase: model.phase };
}
