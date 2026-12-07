/**
 * The form two contact names are compared in: as @voxsol/intents
 * normalizes a name (NFKC, trimmed), then without case and without any
 * spacing. Speech names a contact without its address, so "Ravi Kumar",
 * "ravikumar" and "RAVI  KUMAR" must never be three contacts: the second
 * one is refused before the user signs it. The server compares the same way.
 */
export function contactNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, '');
}

/** Whether `name` is already in use among `names`, compared by contactNameKey. */
export function nameInUse(name: string, names: readonly string[]): boolean {
  const key = contactNameKey(name);
  return names.some((each) => contactNameKey(each) === key);
}
