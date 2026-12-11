import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';

describe('the deletion messages', () => {
  it('uses the banner sentences, in both languages, with the same keys', () => {
    expect(en.Deletion.banner).toBe('This account will be deleted on {date}.');
    expect(en.Deletion.keep).toBe('Keep my account');
    expect(hi.Deletion.banner).toBe('यह खाता {date} को डिलीट हो जाएगा।');
    expect(hi.Deletion.keep).toBe('मेरा खाता रखें');
    expect(Object.keys(en.Deletion)).toEqual(Object.keys(hi.Deletion));
    const text = JSON.stringify(en.Deletion) + JSON.stringify(hi.Deletion);
    expect(text).not.toContain('\u2014');
  });
});
