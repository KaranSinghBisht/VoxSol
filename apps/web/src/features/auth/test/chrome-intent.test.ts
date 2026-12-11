import { describe, expect, it } from 'vitest';
import { chromeIntentUrl } from '../chrome-intent';

describe('chromeIntentUrl', () => {
  it('opens Chrome with an https scheme and a percent-encoded fallback, and drops the hash', () => {
    expect(chromeIntentUrl('https://voxsol.example/hi?from=wa#token')).toBe(
      'intent://voxsol.example/hi?from=wa#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fvoxsol.example%2Fhi%3Ffrom%3Dwa;end',
    );
  });

  it('keeps http when the page itself is http', () => {
    expect(chromeIntentUrl('http://localhost:3000/en')).toBe(
      'intent://localhost:3000/en#Intent;scheme=http;package=com.android.chrome;S.browser_fallback_url=http%3A%2F%2Flocalhost%3A3000%2Fen;end',
    );
  });

  it('refuses a url that is not http or https', () => {
    expect(chromeIntentUrl('javascript:alert(1)')).toBeNull();
    expect(chromeIntentUrl('not a url')).toBeNull();
  });
});
