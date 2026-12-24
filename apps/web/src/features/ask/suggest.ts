import { nearName, type NearName } from '@voxsol/commands';
import type { Intent } from '@voxsol/intents';
import { commandText } from './command-text';
import { readAsk, readingOf, type AskReading } from './read-ask';

/** What Ask shows after the model has read the words. */
export type Suggested =
  /** A payment or a swap: asked about first, and only `command` is ever acted on. */
  | {
      readonly kind: 'confirm';
      readonly command: string;
      readonly reading: AskReading;
      /** The name as it was said, when no model read the words: our own rule knew it by its sound. */
      readonly byEar?: Pick<NearName, 'said' | 'name'>;
    }
  /** A price, a balance, a quote or a reason: nothing that moves money. */
  | { readonly kind: 'answer'; readonly reading: AskReading };

/** Whether the rules understood nothing at all: the only case the model is asked about. */
export function needsModel(reading: AskReading, namesReady: boolean): boolean {
  const { intent } = reading;
  return namesReady && intent.type === 'unknown' && intent.reason === 'not_understood';
}

/**
 * The model's reading as something to show. A payment or a swap becomes a
 * command the rules read back (command-text.ts), shown in the rules' own
 * words and never acted on before the user's yes. One that can't is dropped
 * for what the rules said (`rules`), and so is no answer at all.
 */
export function suggestedBy(
  intent: Intent | null,
  said: string,
  names: readonly string[],
  rules: AskReading,
): Suggested {
  if (intent === null) return { kind: 'answer', reading: rules };
  if (intent.type !== 'send' && intent.type !== 'swap') {
    return { kind: 'answer', reading: readingOf(intent) };
  }
  const command = commandText(intent, names, said);
  if (command === null) return { kind: 'answer', reading: rules };
  return { kind: 'confirm', command, reading: readAsk(command, { contacts: [...names] }, true) };
}

/**
 * What the rules made of the words (`rules`), except where they knew nobody
 * by the name as it was written and one contact sounds like it: "मम्मी" for
 * a contact saved as Mummy. That payment is asked about like a model's, and
 * written back as a plain command with the saved name. If the command lacks
 * something else as well, that is the answer.
 */
export function suggestedByEar(
  said: string,
  names: readonly string[],
  rules: AskReading,
  namesReady: boolean,
): Suggested {
  const { intent } = rules;
  const nobody = intent.type === 'unknown' && intent.reason === 'unknown_contact';
  const near = namesReady && nobody ? nearName(said, names) : null;
  if (near === null) return { kind: 'answer', reading: rules };
  if (near.intent.type === 'unknown') return { kind: 'answer', reading: readingOf(near.intent) };
  const command = commandText(near.intent, names, near.text);
  if (command === null) return { kind: 'answer', reading: rules };
  return {
    kind: 'confirm',
    command,
    reading: readAsk(command, { contacts: [...names] }, true),
    byEar: { said: near.said, name: near.name },
  };
}
