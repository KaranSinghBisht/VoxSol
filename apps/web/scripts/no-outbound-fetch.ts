/**
 * Preloaded into `next start` by `pnpm smoke --reporting`, which gives the
 * server a fake Sentry DSN: every fetch that would leave this machine is
 * refused and named on stderr, so nothing can reach Sentry or anywhere else.
 */
const localFetch = globalThis.fetch;

function urlOf(input: string | URL | Request): URL {
  if (input instanceof Request) return new URL(input.url);
  return input instanceof URL ? input : new URL(input);
}

globalThis.fetch = (input, init) => {
  const url = urlOf(input);
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return localFetch(input, init);
  process.stderr.write(`no-outbound-fetch: refused a request to ${url.origin}\n`);
  return Promise.reject(new TypeError('refused by no-outbound-fetch'));
};
