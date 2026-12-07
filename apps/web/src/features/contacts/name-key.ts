import { contactNameKey } from '@voxsol/intents/contact-name';

/**
 * Two contact names are the same name when their contactNameKey is: as
 * @voxsol/intents normalizes a name (NFKC, trimmed), then without case,
 * spacing or invisible characters, with the well-known Cyrillic and Greek
 * look-alikes folded to Latin. Speech names a contact without its address,
 * so "Ravi Kumar", "ravikumar" and a look-alike can never be three
 * contacts: the second one is refused before the user signs it. The server
 * compares the same way.
 */
export { contactNameKey };

/** Whether `name` is already in use among `names`, compared by contactNameKey. */
export function nameInUse(name: string, names: readonly string[]): boolean {
  const key = contactNameKey(name);
  return names.some((each) => contactNameKey(each) === key);
}
