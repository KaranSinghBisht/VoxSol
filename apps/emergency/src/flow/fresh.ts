/** A preview older than this is prepared again. The wallet is not asked to sign it. */
export const PREVIEW_MAX_AGE_MS = 20_000;

/** True when the preview was prepared more than 20 seconds before `now`. */
export function mustRefresh(preparedAt: number, now: number): boolean {
  return now - preparedAt > PREVIEW_MAX_AGE_MS;
}

/** Sign the fresh preview. Refresh when the injected clock says it is stale. */
export function signChoice(preparedAt: number, now: number): 'refresh' | 'sign' {
  return mustRefresh(preparedAt, now) ? 'refresh' : 'sign';
}

/** The node that simulated. Signing does not read the node box again. */
export function chainToSend<T extends { readonly chain: unknown }>(ready: T): T['chain'] {
  return ready.chain;
}
