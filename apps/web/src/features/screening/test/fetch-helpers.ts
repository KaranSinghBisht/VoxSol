/** The URL a fetch stand-in was called with, as a string. */
export function urlOf(input: RequestInfo | URL | undefined): string {
  if (input === undefined) throw new Error('fetch was not called');
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}
