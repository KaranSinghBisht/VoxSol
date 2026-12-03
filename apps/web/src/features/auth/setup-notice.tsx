/**
 * Renders in place of the app when the Privy app ID is missing or malformed.
 * Development shows how to fix it, in English only, because only developers
 * ever see it (keeping it out of the message catalog keeps it out of every
 * visitor's page). Anywhere else the request fails closed, because the wallet
 * must never run without sign-in.
 */
export function SetupNotice() {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('Sign-in is not configured: NEXT_PUBLIC_PRIVY_APP_ID is missing or invalid.');
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-5">
      <p className="text-lg font-medium">
        Sign-in isn&apos;t set up. Add a 25-character NEXT_PUBLIC_PRIVY_APP_ID to
        apps/web/.env.local.
      </p>
    </main>
  );
}
