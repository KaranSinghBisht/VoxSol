import { UpstreamError } from '../server/upstream';

/** The URL a fetch stand-in was called with. */
export function urlOf(input: RequestInfo | URL | undefined): string {
  if (input === undefined) throw new Error('fetch was not called');
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

/** The JSON body a fetch stand-in was called with. */
export function jsonBodyOf(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== 'string') throw new Error('Expected a JSON string body');
  return JSON.parse(init.body);
}

/** The UpstreamError a call rejects with; fails the test on anything else. */
export async function upstreamFailure(promise: Promise<unknown>): Promise<UpstreamError> {
  const error: unknown = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof UpstreamError)) throw new Error('Expected an UpstreamError');
  return error;
}
