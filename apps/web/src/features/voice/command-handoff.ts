/**
 * Carries a heard command's text from the voice section to the Send
 * section's command entry, where it is read again by the parser against
 * the address book this browser verified, and nothing starts until the
 * user taps "Read". Text only, never the intent: the Send screen decides
 * what the words mean, exactly as when they are typed. Taken once.
 *
 * STUB until the Send lane reads it: the signed-in view puts the text here
 * and opens Send, but CommandBox (features/send/command-box.tsx, not this
 * lane's to edit) doesn't take it yet. The hook it needs is in this
 * feature's README ("The hook in the Send form").
 */
export interface CommandHandoff {
  /** The user it belongs to (a Privy user ID): a new user gets a new, empty one. */
  readonly owner: string | null;
  readonly put: (text: string) => void;
  /** The text put last, once; null after it was taken or when none was put. */
  readonly take: () => string | null;
}

export function createCommandHandoff(owner: string | null): CommandHandoff {
  let held: string | null = null;
  return {
    owner,
    put: (text) => {
      held = text;
    },
    take: () => {
      const text = held;
      held = null;
      return text;
    },
  };
}
