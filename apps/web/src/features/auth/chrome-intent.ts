/**
 * The link that asks Android to open this page in Chrome.
 * Syntax checked against Chrome's intent URL guide: the https URL is moved
 * into `scheme`, the hash is dropped so it cannot break `#Intent`, and
 * `S.browser_fallback_url` is the percent-encoded page for when Chrome is
 * missing. `package=com.android.chrome` is what makes it Chrome.
 */
export function chromeIntentUrl(pageUrl: string): string | null {
  const url = readHttpUrl(pageUrl);
  if (url === null) return null;
  const scheme = url.protocol.slice(0, -1);
  const target = `${url.host}${url.pathname}${url.search}`;
  const fallback = encodeURIComponent(`${url.origin}${url.pathname}${url.search}`);
  return `intent://${target}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${fallback};end`;
}

function readHttpUrl(pageUrl: string): URL | null {
  try {
    const url = new URL(pageUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url;
  } catch {
    return null;
  }
}
