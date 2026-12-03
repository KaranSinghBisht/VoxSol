const GMAIL_DOMAINS: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com']);

/**
 * One key per mailbox, so two spellings of the same inbox compare equal:
 * lowercased, without a "+tag", and for Gmail without dots and with
 * googlemail.com folded into gmail.com. A backup sign-in only helps if it
 * reaches a different inbox from the first one.
 */
export function mailboxKey(address: string): string {
  const trimmed = address.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return trimmed;

  const domain = trimmed.slice(at + 1);
  const local = trimmed.slice(0, at).split('+')[0] ?? '';
  if (!GMAIL_DOMAINS.has(domain)) return `${local}@${domain}`;
  return `${local.replaceAll('.', '')}@gmail.com`;
}
