/** Where a link was opened, when we can tell. A wrong `android` or `ios` hides sign-in. */
export type InAppBrowser = 'none' | 'android' | 'ios';

/** What the signed-out page needs: the guess, and a URL to hand to Chrome or the clipboard. */
export interface InAppNoticeState {
  readonly kind: InAppBrowser;
  readonly pageUrl: string | null;
}

/**
 * Tokens these apps put in the user agent. Generic Android WebView (`wv`) is
 * not one of them: plenty of real browsers and unknown shells look like that,
 * and locking those out would be the wrong yes.
 */
const APP_TOKEN =
  /Instagram|FBAN\/|FB_IAB|FBAV\/|WhatsApp|Telegram|LinkedInApp|TwitterAndroid|Twitter for |Snapchat|Line\/|(?:^|[\s;])X\/\d/;

const ANDROID = /Android/;
const IOS = /iPhone|iPad|iPod/;

/**
 * Instagram, Facebook, WhatsApp, Telegram, LinkedIn, X, Snapchat and Line.
 * Anything else, including a normal mobile browser, is `none`. If the string
 * names an app but not exactly one of Android or iPhone, iPad or iPod, the
 * answer is `none` too.
 */
export function inAppBrowserOf(userAgent: string | null): InAppBrowser {
  if (userAgent === null || userAgent === '') return 'none';
  if (!APP_TOKEN.test(userAgent)) return 'none';
  const android = ANDROID.test(userAgent);
  const ios = IOS.test(userAgent);
  if (android === ios) return 'none';
  return android ? 'android' : 'ios';
}
