import type { CommandTarget } from './command-target';

/**
 * Carries a heard or asked command's text from voice or Ask to the Send or
 * Swap section, where that screen's own parser reads it again (in Send,
 * against the address book this browser verified) into its form, and
 * nothing is signed until the user approves. Text only, never the intent, and bound to the
 * screen the words were meant for. Reading is pure: the screen reads with
 * `peek` and clears with `clear` only after it has mounted, so the words
 * appear once and a render that is thrown away loses nothing.
 */
export interface CommandHandoff {
  /** The user it belongs to (a Privy user ID): a new user gets a new, empty one. */
  readonly owner: string | null;
  /**
   * Records the words for the screen they were meant for. A hand-off with
   * no owner holds nothing. `start` is set only by a tap on "Pay from my
   * main wallet" or "Swap from my main wallet": that screen then starts the
   * check at once, and the passkey still approves.
   */
  readonly put: (target: CommandTarget, text: string, start?: boolean) => void;
  /** The words for `target`, without changing anything; null for another user, target, or a hand-off with no owner. */
  readonly peek: (owner: string | null, target: CommandTarget) => string | null;
  /**
   * Whether the words for `target` asked to start the check, within a
   * minute of the tap. Older words still fill the form but start nothing:
   * a screen that was busy with another send must not start this one later.
   */
  readonly starts: (owner: string | null, target: CommandTarget) => boolean;
  /** Empties the words for `target`; changes nothing for another user, target, or a hand-off with no owner. */
  readonly clear: (owner: string | null, target: CommandTarget) => void;
}

/** How long a tap on "from my main wallet" may wait for its screen to start the check. */
export const START_FRESH_MS = 60_000;

export function createCommandHandoff(
  owner: string | null,
  now: () => number = Date.now,
): CommandHandoff {
  let held: {
    readonly target: CommandTarget;
    readonly text: string;
    readonly start: boolean;
    readonly at: number;
  } | null = null;
  const mine = (caller: string | null, target: CommandTarget) => {
    if (owner === null || caller !== owner) return null;
    if (held === null || held.target !== target) return null;
    return held;
  };
  return {
    owner,
    put: (target, text, start = false) => {
      if (owner === null) return;
      held = { target, text, start, at: now() };
    },
    peek: (caller, target) => mine(caller, target)?.text ?? null,
    starts: (caller, target) => {
      const words = mine(caller, target);
      if (words === null || !words.start) return false;
      const age = now() - words.at;
      return age >= 0 && age < START_FRESH_MS;
    },
    clear: (caller, target) => {
      if (owner === null || caller !== owner) return;
      if (held === null || held.target !== target) return;
      held = null;
    },
  };
}
