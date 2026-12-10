import type { CommandTarget } from './command-target';

/**
 * Carries a heard command's text from the voice section to the Send or
 * Swap section's command entry, where that screen's own parser reads it
 * again (in Send, against the address book this browser verified), and
 * nothing starts until the user taps. Text only, never the intent, and bound to the
 * screen the words were meant for. Reading is pure: the screen reads with
 * `peek` and clears with `clear` only after it has mounted, so the words
 * appear once and a render that is thrown away loses nothing.
 */
export interface CommandHandoff {
  /** The user it belongs to (a Privy user ID): a new user gets a new, empty one. */
  readonly owner: string | null;
  /** Records the words for the screen they were meant for. A hand-off with no owner holds nothing. */
  readonly put: (target: CommandTarget, text: string) => void;
  /** The words for `target`, without changing anything; null for another user, target, or a hand-off with no owner. */
  readonly peek: (owner: string | null, target: CommandTarget) => string | null;
  /** Empties the words for `target`; changes nothing for another user, target, or a hand-off with no owner. */
  readonly clear: (owner: string | null, target: CommandTarget) => void;
}

export function createCommandHandoff(owner: string | null): CommandHandoff {
  let held: { readonly target: CommandTarget; readonly text: string } | null = null;
  return {
    owner,
    put: (target, text) => {
      if (owner === null) return;
      held = { target, text };
    },
    peek: (caller, target) => {
      if (owner === null || caller !== owner) return null;
      if (held === null || held.target !== target) return null;
      return held.text;
    },
    clear: (caller, target) => {
      if (owner === null || caller !== owner) return;
      if (held === null || held.target !== target) return;
      held = null;
    },
  };
}
