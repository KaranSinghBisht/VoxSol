/** What the form already holds, when the user has typed. */
export interface HeldForm {
  readonly dirty: boolean;
  readonly signature: string;
}

export interface IncomingFill {
  readonly signature: string;
}

/**
 * A draft the user has edited is not replaced. An empty form, or a prefill
 * they have not changed, may take the ask. The same fields need no question.
 */
export function replaceDecision(held: HeldForm | null, incoming: IncomingFill): 'fill' | 'ask' {
  if (held === null || !held.dirty) return 'fill';
  if (held.signature === incoming.signature) return 'fill';
  return 'ask';
}
