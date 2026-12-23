const HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/i;

/**
 * The page to open in Chrome or to copy, from the forwarded host, the
 * locale already in the path, and the page's own path after it (such as
 * "/wallet"). A missing or odd host returns null: the copy
 * button can still read the address bar in the browser, and we never build
 * an intent link from a value we do not trust.
 */
export function pageUrlOf(
  hostHeader: string | null,
  protoHeader: string | null,
  locale: string,
  path: '' | '/wallet' = '',
): string | null {
  if (locale !== 'en' && locale !== 'hi') return null;
  const host = hostHeader?.split(',')[0]?.trim() ?? '';
  if (!HOST.test(host) || host.includes('..')) return null;
  const proto = protoHeader?.split(',')[0]?.trim();
  const scheme = proto === 'http' ? 'http' : 'https';
  return `${scheme}://${host}/${locale}${path}`;
}
