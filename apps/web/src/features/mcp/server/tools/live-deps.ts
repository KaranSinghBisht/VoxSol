import 'server-only';
import { getAddressBook, getUser, type Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { isSupportedCurrency, type CurrencyCode } from '@/features/portfolio/currencies';
import { logServerError } from '@/observability/server-log';
import { liveAgent } from './agent-live';
import { loadToolHoldings } from './portfolio-source';
import type { ToolDeps } from './tool-kit';

/** The beta is for India: a user who never chose a currency sees rupees, as the cap is in rupees. */
const FALLBACK_CURRENCY: CurrencyCode = 'INR';

/**
 * What the read tools read in production: the user's row and address book
 * through `@voxsol/db` on the request's pool, and balances through the
 * portfolio's own cached sources. Every read is keyed by the token's user,
 * never by anything in the request.
 */
export function liveToolDeps(db: Db, env: EnvSource): ToolDeps {
  return {
    account: async (userId) => {
      const user = await getUser(db, userId);
      if (user === null) return null;
      const chosen = user.currency ?? '';
      return {
        wallet: user.walletAddress,
        currency: isSupportedCurrency(chosen) ? chosen : FALLBACK_CURRENCY,
      };
    },
    contacts: async (userId) => {
      const book = await getAddressBook(db, userId);
      return book.contacts.map((contact) => ({
        id: contact.id,
        name: contact.name,
        address: contact.address,
      }));
    },
    holdings: (wallet, currency) => loadToolHoldings(wallet, currency, env),
    log: logServerError,
    agent: liveAgent(db, env),
  };
}
