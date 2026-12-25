const DAY_MS = 86_400_000;
/** RFC 9116 asks for an expiry less than a year away. */
const VALID_DAYS = 364;

/**
 * The text of /.well-known/security.txt (RFC 9116), which tells a researcher
 * where to report a security problem. `builtAt` is when the site was built:
 * the file expires VALID_DAYS after that, so every deployment renews it and
 * nobody has to remember to edit a date.
 */
export function buildSecurityTxt(builtAt: Date): string {
  const expires = new Date(builtAt.getTime() + VALID_DAYS * DAY_MS);
  return [
    'Contact: mailto:support@voxsol.app',
    `Expires: ${expires.toISOString()}`,
    'Preferred-Languages: en, hi',
    'Canonical: https://voxsol.app/.well-known/security.txt',
    'Policy: https://github.com/KaranSinghBisht/VoxSol/blob/main/SECURITY.md',
    '',
  ].join('\n');
}
