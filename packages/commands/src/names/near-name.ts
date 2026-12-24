import type { Intent } from '@voxsol/intents';
import { contactNameKey } from '@voxsol/intents/contact-name';
import { parseCommand } from '../parser/parse-command';
import { tokenize, type Token } from '../text/tokenize';
import { soundsLike } from './sounds-like';

/** The longest name looked for, in words: "Rahul Verma ji", "Meta Mask". */
const MAX_NAME_WORDS = 4;

/** A saved contact a command seems to name, though not as the name was saved. */
export interface NearName {
  /** The words that sound like the contact, as they were said. */
  readonly said: string;
  /** The contact, as saved. */
  readonly name: string;
  /** The command with the saved name in their place, and what it reads as. */
  readonly text: string;
  /** A payment to that contact, or why it is refused even so ("How much?"). */
  readonly intent: Intent;
}

interface Place {
  readonly from: number;
  readonly to: number;
}

/** Every run of up to four words with no punctuation between them, longest first. */
function runsOfWords(tokens: readonly Token[]): Place[] {
  const places: Place[] = [];
  for (let length = MAX_NAME_WORDS; length > 0; length -= 1) {
    for (let from = 0; from + length <= tokens.length; from += 1) {
      const to = from + length;
      if (tokens.slice(from, to).every((token) => !token.punct)) places.push({ from, to });
    }
  }
  return places;
}

const written = (tokens: readonly Token[]): string => tokens.map((token) => token.raw).join(' ');

/** The command with `name` in that place, unless the parser still knows nobody by it. */
function namedThere(
  tokens: readonly Token[],
  { from, to }: Place,
  name: string,
  contacts: readonly string[],
): NearName | null {
  const said = written(tokens.slice(from, to));
  if (!soundsLike(said, name)) return null;
  const text = [written(tokens.slice(0, from)), name, written(tokens.slice(to))]
    .filter((part) => part !== '')
    .join(' ');
  const intent = parseCommand(text, { contacts: [...contacts] });
  const named =
    intent.type === 'send'
      ? contactNameKey(intent.contact) === contactNameKey(name)
      : intent.type === 'unknown' && intent.reason !== 'unknown_contact';
  return named ? { said, name, text, intent } : null;
}

const isPayment = ({ intent }: NearName): boolean => intent.type === 'send';

/**
 * For a command `parseCommand` refused because it knows nobody by that name:
 * the one saved contact whose name sounds like what was said, and what the
 * command is with that name in it. Every rule of the parser still holds,
 * since it reads the command again. Null when nobody sounds like it, or
 * when two contacts do.
 *
 * A payment found this way is something to ask the user about, never to
 * act on.
 */
export function nearName(text: string, contacts: readonly string[]): NearName | null {
  const tokens = tokenize(text);
  const places = runsOfWords(tokens);
  const found = contacts.flatMap((name) => {
    const near = places.flatMap((place) => namedThere(tokens, place, name, contacts) ?? []);
    return near.find(isPayment) ?? near[0] ?? [];
  });
  const payments = found.filter(isPayment);
  const [first, ...others] = payments.length > 0 ? payments : found;
  return first !== undefined && others.length === 0 ? first : null;
}
