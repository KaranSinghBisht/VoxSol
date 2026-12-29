import * as z from 'zod';
import {
  contactNameProblem,
  MAX_CONTACT_NAME_LENGTH,
  type ContactNameProblem,
} from './contact-name';

/** What the model is told when a name breaks the contact-name rule. */
const PROBLEM_MESSAGES: Readonly<Record<ContactNameProblem, string>> = {
  empty: 'Use the name of a saved contact.',
  too_long: `Use a name of at most ${String(MAX_CONTACT_NAME_LENGTH)} characters.`,
  hidden_character: 'Use a plain name, without control or invisible characters.',
  address: 'Use the name of a saved contact, never an address.',
  long_number: 'Use the name of a saved contact, never a phone or account number.',
  mixed_scripts: 'Use the name as it is saved, in one script.',
  not_normalized: 'Use the name in plain characters, without outer spaces.',
};

/**
 * A contact name as the user said it, for code to look up in the signed
 * address book; the model never produces addresses. It is normalized with
 * NFKC and trimmed, then checked with contactNameProblem, the same rule
 * @voxsol/spoken-preview applies to the recipient it reads out. This is an
 * input-quality filter, not proof that the contact exists: only the signed
 * address-book lookup can establish that.
 */
export const ContactName = z
  .string()
  .normalize('NFKC')
  .trim()
  .superRefine((name, ctx) => {
    const problem = contactNameProblem(name);
    if (problem !== null) ctx.addIssue(PROBLEM_MESSAGES[problem]);
  })
  .describe(
    'The name of a saved contact, as the user said it, for example "Mom". Never an address, phone number or account number.',
  );

export type ContactName = z.infer<typeof ContactName>;
