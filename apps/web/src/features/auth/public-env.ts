/**
 * Privy's public identifiers. They are public by design: the browser starts
 * Privy with them, and the server builds the JWKS URL from the app ID and
 * checks it as the audience of every access token.
 */
export interface PrivyPublicEnv {
  readonly appId: string;
  readonly clientId?: string;
}

/** `process.env`, or a plain object in tests. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/**
 * Privy app IDs are exactly 25 lowercase letters and digits, like
 * cmx5lad1k011p0gl5c9nqdy0i. PrivyProvider 3.52.1 refuses any other length.
 */
const APP_ID = /^[a-z0-9]{25}$/;

/** App client IDs are "client-" and then letters and digits. */
const CLIENT_ID = /^client-[A-Za-z0-9]{10,100}$/;

/**
 * The Privy IDs from the environment, or null when the app ID is missing or
 * either ID is malformed. A blank client ID counts as unset, because
 * .env.example leaves it blank. Pass `process.env` from server code at
 * request time, so the values are read when the request runs, not inlined
 * at build time.
 */
export function readPrivyPublicEnv(env: EnvSource): PrivyPublicEnv | null {
  const appId = env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (appId === undefined || !APP_ID.test(appId)) return null;

  const clientId = env.NEXT_PUBLIC_PRIVY_CLIENT_ID;
  if (clientId === undefined || clientId === '') return { appId };
  return CLIENT_ID.test(clientId) ? { appId, clientId } : null;
}
