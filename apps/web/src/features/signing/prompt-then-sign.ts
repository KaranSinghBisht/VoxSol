import { signingFailureOf, type SigningFailure } from './signing-failure';

/**
 * The longest each step may take: Privy's MFA prompt, then the signature.
 * Long enough to find a phone and type an authenticator code; short enough
 * that a prompt that never opens doesn't leave the screen on "signing".
 * Privy 3.52.1's promptMfa never settles when its wallet iframe isn't
 * ready: it throws inside an async promise executor, so the rejection is
 * lost.
 */
export const STEP_DEADLINE_MS = 120_000;

const TIMED_OUT = Symbol('timed out');

/** `promise`, or TIMED_OUT once `ms` have passed without it settling. */
async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
    }, ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long each step took: Privy's MFA prompt, then everything after it up to the signature. */
export interface SigningTiming {
  readonly mfaMs: number;
  readonly signMs: number;
}

export type Signed<T> =
  | { readonly ok: true; readonly value: T; readonly timing: SigningTiming }
  | { readonly ok: false; readonly failure: SigningFailure };

export function fail<T>(failure: SigningFailure): Signed<T> {
  return { ok: false, failure };
}

export interface PromptThenSign {
  readonly promptMfa: () => Promise<void>;
  /** Closes Privy's MFA prompt, best effort, once the deadline has passed. */
  readonly cancelMfa: () => void;
  /** The bytes to sign, asked for once the passkey has been given, or why there are none. */
  readonly bytes: () => Promise<Uint8Array | SigningFailure>;
  readonly sign: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly now: () => number;
  readonly deadlineMs: number;
}

/** One step under the deadline: its value, or the fixed failure it came to. */
async function step<T>(run: () => Promise<T>, ms: number): Promise<{ value: T } | SigningFailure> {
  try {
    const value = await withDeadline(run(), ms);
    return value === TIMED_OUT ? 'timed_out' : { value };
  } catch (error) {
    return signingFailureOf(error);
  }
}

/**
 * Privy's MFA prompt, then what to sign, then the signature, each under the
 * deadline. The prompt is called before anything is awaited, so a tap that
 * starts signing also starts Privy's passkey screen (see use-signer.ts).
 * Every rejection becomes a fixed failure.
 */
export async function promptThenSign(steps: PromptThenSign): Promise<Signed<Uint8Array>> {
  const started = steps.now();
  const prompted = await step(steps.promptMfa, steps.deadlineMs);
  if (prompted === 'timed_out') steps.cancelMfa();
  if (typeof prompted === 'string') return fail(prompted);
  const verified = steps.now();
  const asked = await step(steps.bytes, steps.deadlineMs);
  if (typeof asked === 'string') return fail(asked);
  const { value: bytes } = asked;
  if (typeof bytes === 'string') return fail(bytes);
  const signed = await step(() => steps.sign(bytes), steps.deadlineMs);
  if (typeof signed === 'string') return fail(signed);
  const timing = { mfaMs: verified - started, signMs: steps.now() - verified };
  return { ok: true, value: signed.value, timing };
}
