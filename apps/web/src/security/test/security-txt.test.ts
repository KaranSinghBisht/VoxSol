import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSecurityTxt } from '../security-txt';

const BUILT_AT = new Date('2026-12-04T00:00:00.000Z');
/** The repository's security policy, which names the same contact. */
const POLICY = readFileSync(new URL('../../../../../SECURITY.md', import.meta.url), 'utf8');

/** The value of one field, or every value when the field repeats. */
function field(text: string, name: string): string[] {
  return text
    .split('\n')
    .filter((line) => line.startsWith(`${name}: `))
    .map((line) => line.slice(name.length + 2));
}

describe('buildSecurityTxt', () => {
  const text = buildSecurityTxt(BUILT_AT);

  it('gives one contact, the email address that SECURITY.md gives for reports', () => {
    const contacts = field(text, 'Contact');
    expect(contacts).toHaveLength(1);
    const address = /^mailto:(\S+@\S+)$/.exec(contacts[0] ?? '')?.[1];
    expect(address).toBeDefined();
    expect(POLICY).toContain(`**Email:** ${String(address)}.`);
  });

  it('expires 364 days after the build, which is under the year RFC 9116 allows', () => {
    expect(field(text, 'Expires')).toEqual(['2027-12-03T00:00:00.000Z']);
  });

  it('moves the expiry forward with a later build', () => {
    const later = buildSecurityTxt(new Date('2027-01-01T12:30:00.000Z'));
    expect(field(later, 'Expires')).toEqual(['2027-12-31T12:30:00.000Z']);
  });

  it('points at its own address and at the policy, over https', () => {
    expect(field(text, 'Canonical')).toEqual(['https://voxsol.app/.well-known/security.txt']);
    expect(field(text, 'Policy')).toHaveLength(1);
    expect(field(text, 'Policy')[0]).toMatch(/^https:\/\/github\.com\/.+\/SECURITY\.md$/);
  });

  it('is plain lines of "Field: value" ending in a newline', () => {
    expect(text.endsWith('\n')).toBe(true);
    for (const line of text.trimEnd().split('\n')) {
      expect(line).toMatch(/^[A-Za-z-]+: \S/);
    }
  });
});
