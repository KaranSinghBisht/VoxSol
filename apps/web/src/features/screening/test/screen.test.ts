import { describe, expect, it } from 'vitest';
import type { ListLoad, SanctionsList } from '../sanctions-list';
import {
  MAX_CLOCK_AHEAD_MS,
  MAX_LIST_AGE_MS,
  permitsSend,
  screenAddresses,
  screeningLogFields,
  screeningRefusal,
  type ScreeningVerdict,
} from '../screen';
import { LISTED_SOLANA } from './sdn-fixture';

const FETCHED_AT = Date.UTC(2026, 11, 7, 23, 10);
const LIST: SanctionsList = {
  publishedOn: '2026-12-02',
  fetchedAt: FETCHED_AT,
  recordCount: 19_630,
  digitalCurrencyAddressCount: 1_082,
  solanaAddresses: [...LISTED_SOLANA],
  unreadableSolanaIds: 0,
};
const LOADED: ListLoad = { ok: true, list: LIST };

/** Two unlisted mainnet addresses: the USDC and USDT mints. */
const CLEAN = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const CLEAN_TOO = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const LISTED = '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U';

describe('screenAddresses', () => {
  it('clears an address that is not on a current list', () => {
    expect(screenAddresses(LOADED, [CLEAN], FETCHED_AT)).toEqual({
      outcome: 'clear',
      list: { publishedOn: '2026-12-02', fetchedAt: FETCHED_AT },
    });
  });

  it.each(LISTED_SOLANA)('finds the listed address %s', (address) => {
    expect(screenAddresses(LOADED, [address], FETCHED_AT).outcome).toBe('listed');
  });

  it('finds a listed address among several, such as a recipient and its token account', () => {
    expect(screenAddresses(LOADED, [CLEAN, LISTED, CLEAN_TOO], FETCHED_AT).outcome).toBe('listed');
  });

  it('matches exactly: changing the case of one letter is another address', () => {
    const otherCase = LISTED.replace('W', 'w');
    expect(screenAddresses(LOADED, [otherCase], FETCHED_AT).outcome).not.toBe('listed');
  });

  it.each([
    ['nothing', []],
    ['an Ethereum address', ['0xe05f529f5284d75624eba386cb716928c3b54a2a']],
    ['a clean address next to garbage', [CLEAN, 'not an address']],
  ])('cannot say for %s', (_label, addresses) => {
    expect(screenAddresses(LOADED, addresses, FETCHED_AT)).toEqual({
      outcome: 'cannot_say',
      reason: 'not_an_address',
    });
  });
});

describe('screenAddresses and freshness', () => {
  it('still answers when the list is exactly 72 hours old', () => {
    expect(screenAddresses(LOADED, [CLEAN], FETCHED_AT + MAX_LIST_AGE_MS).outcome).toBe('clear');
  });

  it('cannot say one millisecond later, even for a listed address', () => {
    const later = FETCHED_AT + MAX_LIST_AGE_MS + 1;
    for (const address of [CLEAN, LISTED]) {
      expect(screenAddresses(LOADED, [address], later)).toEqual({
        outcome: 'cannot_say',
        reason: 'list_too_old',
      });
    }
  });

  it('judges age by the fetch time, not by OFAC publication date', () => {
    const quietWeek = { ...LIST, publishedOn: '2026-11-23' };
    expect(screenAddresses({ ok: true, list: quietWeek }, [CLEAN], FETCHED_AT).outcome).toBe(
      'clear',
    );
  });

  it('allows a little clock skew, but not a list stamped in the future', () => {
    expect(screenAddresses(LOADED, [CLEAN], FETCHED_AT - MAX_CLOCK_AHEAD_MS).outcome).toBe('clear');
    expect(screenAddresses(LOADED, [CLEAN], FETCHED_AT - MAX_CLOCK_AHEAD_MS - 1)).toEqual({
      outcome: 'cannot_say',
      reason: 'list_clock_ahead',
    });
  });

  it.each(['no_list', 'list_unavailable'] as const)(
    'cannot say when the load gave %s',
    (reason) => {
      expect(screenAddresses({ ok: false, reason }, [CLEAN], FETCHED_AT)).toEqual({
        outcome: 'cannot_say',
        reason,
      });
    },
  );
});

describe('what callers do with a verdict', () => {
  const clear: ScreeningVerdict = { outcome: 'clear', list: LIST };
  const listed: ScreeningVerdict = { outcome: 'listed', list: LIST };
  const cannotSay: ScreeningVerdict = { outcome: 'cannot_say', reason: 'list_too_old' };

  it('lets only "clear" through: "cannot say" refuses like "listed"', () => {
    expect(permitsSend(clear)).toBe(true);
    expect(permitsSend(listed)).toBe(false);
    expect(permitsSend(cannotSay)).toBe(false);
  });

  it('names the refusal by whose address it was', () => {
    expect(screeningRefusal(clear, 'recipient')).toBeNull();
    expect(screeningRefusal(listed, 'recipient')).toBe('recipient_blocked');
    expect(screeningRefusal(listed, 'own_wallet')).toBe('own_wallet_blocked');
    expect(screeningRefusal(cannotSay, 'recipient')).toBe('check_unavailable');
    expect(screeningRefusal(cannotSay, 'own_wallet')).toBe('check_unavailable');
  });

  it('logs the outcome and the list date, never the address', () => {
    const verdict = screenAddresses(LOADED, [LISTED], FETCHED_AT);
    const fields = screeningLogFields('recipient', verdict);
    expect(fields).toEqual({
      party: 'recipient',
      outcome: 'listed',
      listPublishedOn: '2026-12-02',
      listFetchedAt: '2026-12-07T23:10:00.000Z',
    });
    expect(JSON.stringify(fields)).not.toContain(LISTED);
  });

  it('logs why it could not say', () => {
    expect(screeningLogFields('own_wallet', cannotSay)).toEqual({
      party: 'own_wallet',
      outcome: 'cannot_say',
      reason: 'list_too_old',
    });
  });
});
