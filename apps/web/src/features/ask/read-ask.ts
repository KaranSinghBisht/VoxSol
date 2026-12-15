import { parseCommand, type CommandContext } from '@voxsol/commands';
import { ContactName, type Intent } from '@voxsol/intents';
import { commandTarget, type CommandTarget } from '@/features/voice/command-target';
import { heardWords, type HeardWords } from '@/features/voice/heard-words';

export interface AskReading {
  readonly intent: Intent;
  readonly words: HeardWords;
  readonly target: CommandTarget | null;
  /** A name was refused only because this browser's book is not ready. */
  readonly namesPending: boolean;
}

/**
 * The same parser voice uses, in this browser. Names are passed only once
 * the verified book is ready; until then a missing name is "not yet", not
 * "not in your contacts".
 */
export function readAsk(text: string, context: CommandContext, namesReady: boolean): AskReading {
  const intent = parseCommand(text, context);
  const namesPending =
    !namesReady && intent.type === 'unknown' && intent.reason === 'unknown_contact';
  return {
    intent,
    words: heardWords(intent),
    target: commandTarget(intent),
    namesPending,
  };
}

/** A typed intent that did not come from the rules, in the same shape. */
export function readingOf(intent: Intent): AskReading {
  return {
    intent,
    words: heardWords(intent),
    target: commandTarget(intent),
    namesPending: false,
  };
}

/** Payable names only, and only ones the parser's own name rule accepts. */
export function payableNames(
  entries: readonly { readonly name: string; readonly setAside: string | null }[],
): string[] {
  return entries
    .filter((entry) => entry.setAside === null)
    .map((entry) => entry.name)
    .filter((name) => ContactName.safeParse(name).success);
}

/**
 * The words handed to Send or Swap: the typed text, never a rewritten
 * intent. Null when the reading is not a send or a swap, so nothing is offered.
 */
export function handoffOf(
  target: CommandTarget | null,
  text: string,
): { readonly target: CommandTarget; readonly text: string } | null {
  if (target === null) return null;
  return { target, text };
}
