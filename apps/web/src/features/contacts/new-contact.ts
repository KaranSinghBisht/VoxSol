import { isAddress, type Address } from '@solana/kit';
import { contactNameProblem, type ContactNameProblem } from '@voxsol/intents/contact-name';
import { isContactNameLine } from '@voxsol/solana/message';
import { nameInUse } from './name-key';

/**
 * Why a name can't be saved: the @voxsol/intents rule (the name is
 * normalized first, so `not_normalized` never comes up), or a name already
 * in use as contactNameKey compares names.
 */
export const NAME_PROBLEMS = [
  'empty',
  'too_long',
  'hidden_character',
  'address',
  'long_number',
  'mixed_scripts',
  'taken',
] as const;
export type NameProblem = (typeof NAME_PROBLEMS)[number];

/** Why a pasted address can't be saved. */
export const ADDRESS_PROBLEMS = ['empty', 'not_an_address', 'own_wallet'] as const;
export type AddressProblem = (typeof ADDRESS_PROBLEMS)[number];

/** A contact ready to be reviewed and signed: a valid name and a valid address. */
export interface NewContact {
  readonly name: string;
  readonly address: Address;
}

export type NewContactCheck =
  | { readonly ok: true; readonly contact: NewContact }
  | {
      readonly ok: false;
      readonly name: NameProblem | null;
      readonly address: AddressProblem | null;
    };

export interface ContactContext {
  /** The session's wallet, from Privy in this browser. */
  readonly wallet: Address;
  /** Every name the address book holds now. */
  readonly namesInUse: readonly string[];
}

function ruleProblem(problem: ContactNameProblem): NameProblem {
  // A normalized name can't be `not_normalized`; were it ever, it has hidden characters.
  return problem === 'not_normalized' ? 'hidden_character' : problem;
}

function nameProblem(name: string, namesInUse: readonly string[]): NameProblem | null {
  const problem = contactNameProblem(name);
  if (problem !== null) return ruleProblem(problem);
  // The intents rule already refuses line breaks; the signed record's own check stays the last word.
  if (!isContactNameLine(name)) return 'hidden_character';
  return nameInUse(name, namesInUse) ? 'taken' : null;
}

function addressProblem(address: string, wallet: Address): AddressProblem | null {
  if (address === '') return 'empty';
  if (!isAddress(address)) return 'not_an_address';
  return address === wallet ? 'own_wallet' : null;
}

/**
 * Checks what the user typed and pasted. The name is normalized as
 * @voxsol/intents does (NFKC, trimmed) and saved that way; the address only
 * loses outer spaces a paste can bring, and must then be exactly an
 * address, never guessed or corrected.
 */
export function checkNewContact(
  input: { readonly name: string; readonly address: string },
  context: ContactContext,
): NewContactCheck {
  const name = input.name.normalize('NFKC').trim();
  const address = input.address.trim();
  const problems = {
    name: nameProblem(name, context.namesInUse),
    address: addressProblem(address, context.wallet),
  };
  if (problems.name === null && problems.address === null && isAddress(address)) {
    return { ok: true, contact: { name, address } };
  }
  return { ok: false, ...problems };
}
