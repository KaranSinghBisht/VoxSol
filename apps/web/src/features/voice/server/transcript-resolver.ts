import 'server-only';
import { parseCommand } from '@voxsol/commands';
import { ContactName, Intent, contactNameKey } from '@voxsol/intents';
import { holdsAddress } from './transcript-text';

/** What a resolver may use: the names in the user's address book, nothing else. */
export interface ResolverContext {
  readonly contacts: readonly string[];
}

/**
 * The one step from a transcript to a typed intent. Today the rule-based
 * parser in @voxsol/commands; a model behind strict tool schemas can take
 * its place later without anything else changing, because whatever it
 * returns goes through `resolveTranscript` below.
 */
export type TranscriptResolver = (
  transcript: string,
  context: ResolverContext,
  signal: AbortSignal,
) => Promise<unknown>;

/** The parser, no model: zero wrong actions on its hostile set (packages/commands/README.md). */
export const ruleResolver: TranscriptResolver = (transcript, context) =>
  Promise.resolve(parseCommand(transcript, { contacts: [...context.contacts] }));

const NOT_UNDERSTOOD: Intent = { type: 'unknown', reason: 'not_understood' };

/** A send to a name the context holds, compared as the address book compares names. */
function namesSavedContact(intent: Intent, context: ResolverContext): boolean {
  if (intent.type !== 'send') return true;
  const wanted = contactNameKey(intent.contact);
  return context.contacts.some((name) => contactNameKey(name) === wanted);
}

/**
 * The resolver's answer, held to the rules whatever produced it: it must
 * parse as an `Intent` (so a token is one of the beta's and an amount is
 * exact), a transcript holding anything like an address is refused
 * outright, and a send must name a saved contact. A resolver that throws or
 * answers anything else gives `not_understood`, never a guess.
 */
export async function resolveTranscript(
  resolver: TranscriptResolver,
  transcript: string,
  context: ResolverContext,
  signal: AbortSignal,
): Promise<Intent> {
  if (holdsAddress(transcript)) return { type: 'unknown', reason: 'unsupported_action' };
  const contacts = context.contacts.filter((name) => ContactName.safeParse(name).success);
  let answer: unknown;
  try {
    answer = await resolver(transcript, { contacts }, signal);
  } catch {
    // A resolver that fails understood nothing.
    return NOT_UNDERSTOOD;
  }
  const parsed = Intent.safeParse(answer);
  if (!parsed.success) return NOT_UNDERSTOOD;
  if (!namesSavedContact(parsed.data, { contacts })) {
    return { type: 'unknown', reason: 'unknown_contact' };
  }
  return parsed.data;
}
