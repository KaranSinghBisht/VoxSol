import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../../src/client.ts';
import { oauthStore } from '../../src/oauth/oauth-store.ts';
import type { NewProposal } from '../../src/proposals/proposal-input.ts';
import { swapProposal } from './fixtures.ts';

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

function randomHash(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

/** A live connection of this user's to Claude, as its first token exchange leaves it. */
export async function proposeGrant(
  db: Queryable,
  userId: string,
  scopes: ('read' | 'propose')[] = ['read', 'propose'],
) {
  const store = oauthStore(db);
  const code = randomHash();
  const grant = await store.createGrant(
    {
      userId,
      clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      clientName: 'Claude',
      redirectUri: REDIRECT,
      scopes,
      resource: 'https://voxsol.app/mcp',
      lifetimeSeconds: 90 * 24 * 3600,
    },
    {
      hash: code,
      redirectUri: REDIRECT,
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      lifetimeSeconds: 60,
    },
  );
  const redeemed = await store.redeemCode(code);
  if (redeemed.status !== 'ok') throw new Error(`the code was not redeemed: ${redeemed.status}`);
  const saved = await store.saveTokens(grant.id, [
    { hash: randomHash(), kind: 'access', lifetimeSeconds: 600 },
    { hash: randomHash(), kind: 'refresh', lifetimeSeconds: 30 * 24 * 3600 },
  ]);
  if (!saved) throw new Error('the tokens were not saved');
  return grant;
}

/** The swap the request tests ask for. */
export const ASKED_SWAP = {
  kind: 'swap' as const,
  from: 'USDC' as const,
  to: 'SOL' as const,
  amount: '10',
  unit: 'token' as const,
};

/** The proposal a plan makes for that swap. */
export function askedProposal(): NewProposal {
  const { from, to, amount, unit } = ASKED_SWAP;
  return {
    ...swapProposal(),
    source: 'mcp',
    intent: { type: 'swap', from, to, amount: { value: amount, unit } },
  };
}
