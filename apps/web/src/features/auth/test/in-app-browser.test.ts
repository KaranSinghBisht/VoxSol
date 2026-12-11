import { describe, expect, it } from 'vitest';
import { inAppBrowserOf, type InAppBrowser } from '../in-app-browser';

const ANDROID = 'Linux; Android 13; Pixel 7';
const IPHONE = 'iPhone; CPU iPhone OS 17_2 like Mac OS X';

const CASES: readonly {
  readonly name: string;
  readonly ua: string;
  readonly kind: InAppBrowser;
}[] = [
  {
    name: 'Instagram Android',
    ua: `Mozilla/5.0 (${ANDROID} Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 Instagram 312.1.0.34.109 Android`,
    kind: 'android',
  },
  {
    name: 'Instagram iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 312.1.0.34.109`,
    kind: 'ios',
  },
  {
    name: 'Facebook Android',
    ua: `Mozilla/5.0 (${ANDROID}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/445.0.0.0.0;]`,
    kind: 'android',
  },
  {
    name: 'Facebook iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/445.0.0.0.0;]`,
    kind: 'ios',
  },
  {
    name: 'WhatsApp Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 WhatsApp/2.24.1.78`,
    kind: 'android',
  },
  {
    name: 'WhatsApp iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.24.1.78`,
    kind: 'ios',
  },
  {
    name: 'Telegram Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36 Telegram-Android/10.6.2`,
    kind: 'android',
  },
  {
    name: 'Telegram iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram/10.6.2`,
    kind: 'ios',
  },
  {
    name: 'LinkedIn Android',
    ua: `Mozilla/5.0 (${ANDROID}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 LinkedInApp/4.1.0`,
    kind: 'android',
  },
  {
    name: 'LinkedIn iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 LinkedInApp/4.1.0`,
    kind: 'ios',
  },
  {
    name: 'X Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36 TwitterAndroid`,
    kind: 'android',
  },
  {
    name: 'X iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone`,
    kind: 'ios',
  },
  {
    name: 'X iPhone current token',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 X/10.48.0`,
    kind: 'ios',
  },
  {
    name: 'Snapchat Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 Snapchat/12.80.0.0`,
    kind: 'android',
  },
  {
    name: 'Snapchat iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.80.0.0`,
    kind: 'ios',
  },
  {
    name: 'Line Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36 Line/13.20.0`,
    kind: 'android',
  },
  {
    name: 'Line iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Line/13.20.0`,
    kind: 'ios',
  },
  {
    name: 'Chrome Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36`,
    kind: 'none',
  },
  {
    name: 'Chrome desktop',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Safari/537.36',
    kind: 'none',
  },
  {
    name: 'Safari iPhone',
    ua: `Mozilla/5.0 (${IPHONE}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1`,
    kind: 'none',
  },
  {
    name: 'Safari desktop',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
    kind: 'none',
  },
  {
    name: 'Samsung Internet',
    ua: 'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
    kind: 'none',
  },
  {
    name: 'Firefox Android',
    ua: 'Mozilla/5.0 (Android 13; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
    kind: 'none',
  },
  {
    name: 'Firefox desktop',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
    kind: 'none',
  },
  {
    name: 'Edge Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36 EdgA/120.0.2210.144`,
    kind: 'none',
  },
  {
    name: 'Edge desktop',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Safari/537.36 Edg/120.0.2210.144',
    kind: 'none',
  },
  {
    name: 'Brave Android',
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36`,
    kind: 'none',
  },
  {
    name: 'Brave desktop',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Safari/537.36',
    kind: 'none',
  },
];

describe('inAppBrowserOf', () => {
  it.each(CASES)('$name is $kind', ({ ua, kind }) => {
    expect(inAppBrowserOf(ua)).toBe(kind);
  });

  it('says none when the string is missing, a bare webview, or not one mobile system', () => {
    expect(inAppBrowserOf(null)).toBe('none');
    expect(inAppBrowserOf('')).toBe('none');
    expect(
      inAppBrowserOf(
        'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36',
      ),
    ).toBe('none');
    expect(inAppBrowserOf('Instagram 312.0.0')).toBe('none');
    expect(inAppBrowserOf(`Mozilla/5.0 (${ANDROID}; ${IPHONE}) Instagram 1.0`)).toBe('none');
  });
});
