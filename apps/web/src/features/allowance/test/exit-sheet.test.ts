import type { LeftBehind } from '@voxsol/allowance';
import type { AccountState, ObservedChange } from '@voxsol/solana/observe';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { ALLOWANCE_TOKENS } from '../constants';
import type { PermitSummary } from '../gate/summary';
import { choicesKept, sheetOf, summaryChanged, type SheetInput } from '../exit/sheet-lines';
import { formatMoney } from '@/features/portfolio/currencies';
import { addressOf } from './helpers';

/**
 * The sheet is drawn from the permit summary. A number that is not on the
 * summary, or on an account the simulation observed, is left out.
 */

function listed(symbol: 'SOL' | 'USDC'): (typeof ALLOWANCE_TOKENS)[number] {
  const found = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (found === undefined) throw new Error(symbol);
  return found;
}

const SOL = listed('SOL');
const USDC = listed('USDC');
const SIGNER = addressOf(2);

function state(lamports: bigint): AccountState {
  return {
    lamports,
    programOwner: addressOf(1),
    executable: false,
    dataLength: 0,
    token: null,
  };
}

function observed(over: Partial<ObservedChange> = {}): ObservedChange {
  return {
    movements: [],
    fee: { payer: SIGNER, paidByUser: true, base: 5_000n, priority: 0n },
    deposits: {
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [],
      openedOwnAccounts: [],
    },
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: 2_000_000_000n, lamportsAfter: 2_000_000_000n },
    accounts: [],
    ...over,
  };
}

function summary(over: Partial<PermitSummary> = {}): PermitSummary {
  return {
    operation: 'move_home',
    config: addressOf(3),
    signer: SIGNER,
    observed: observed(),
    feeLamports: 5_000n,
    leftBehind: [],
    staleAtMs: 10_000,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: SIGNER,
    continues: false,
    stuck: [],
    ...over,
  };
}

function input(over: Partial<SheetInput> = {}): SheetInput {
  return {
    summary: summary(),
    choices: { unwrapSol: true, closeTokenAccounts: true },
    language: 'en',
    prices: null,
    floatAmount: null,
    floatStays: false,
    changed: false,
    held: false,
    refreshing: false,
    pastStale: false,
    neutral: false,
    ...over,
  };
}

describe('sheetOf', () => {
  it('describes money that arrives, and the fee, from the summary', () => {
    const arrives = 1_000_000n;
    const sheet = sheetOf(
      input({
        summary: summary({
          observed: observed({ movements: [{ mint: USDC.mint, leaves: 0n, arrives }] }),
        }),
      }),
    );
    const text = formatTokenAmount({ mint: USDC.mint, baseUnits: arrives });
    expect(sheet.happens).toBe('home');
    expect(sheet.amounts).toEqual([{ mint: USDC.mint, text, beside: null }]);
    expect(sheet.described).toContain(text);
    expect(sheet.fee).toBe(formatTokenAmount({ mint: SOL.mint, baseUnits: 5_000n }));
  });

  it('does not describe a home section when nothing arrives', () => {
    const sheet = sheetOf(input({ summary: summary({ operation: 'stop' }) }));
    expect(sheet.happens).toBe('stop');
    expect(sheet.amounts).toEqual([]);
    expect(sheet.described).toBeNull();
    expect(sheet.fee).toBe(formatTokenAmount({ mint: SOL.mint, baseUnits: 5_000n }));
  });

  it('puts rupees in the sentence and beside the amount, and other currencies only beside it', () => {
    const arrives = 1_000_000n;
    const home = summary({
      observed: observed({ movements: [{ mint: USDC.mint, leaves: 0n, arrives }] }),
    });
    const rupees = sheetOf(
      input({
        summary: home,
        prices: { currency: 'INR', locale: 'en', price: () => 80 },
      }),
    );
    const dollars = sheetOf(
      input({
        summary: home,
        prices: { currency: 'USD', locale: 'en', price: () => 1 },
      }),
    );
    expect(rupees.amounts[0]?.beside).toBe(formatMoney(80, 'INR', 'en'));
    expect(rupees.described).toContain('₹');
    expect(dollars.amounts[0]?.beside).toBe(formatMoney(1, 'USD', 'en'));
    expect(dollars.described).toBeNull();
  });

  it('uses observed lamports for what stays, and no figure when the account was not observed', () => {
    const account = addressOf(4);
    const kept: LeftBehind = { what: 'swig_account', account, reason: 'kept_for_the_allowance' };
    const bare = sheetOf(input({ summary: summary({ leftBehind: [kept] }) }));
    const seen = sheetOf(
      input({
        summary: summary({
          leftBehind: [kept],
          observed: observed({
            accounts: [
              {
                address: account,
                before: state(1_000_000n),
                after: state(1_000_000n),
                userControlled: false,
              },
            ],
          }),
        }),
      }),
    );
    expect(bare.stays).toEqual([{ key: 'account', amount: null }]);
    expect(seen.stays).toEqual([
      { key: 'account', amount: formatTokenAmount({ mint: SOL.mint, baseUnits: 1_000_000n }) },
    ]);
  });

  it('names rent only when it does not come back to the session, and shows the fee float amount', () => {
    const elsewhere = addressOf(6);
    const amount = formatTokenAmount({ mint: SOL.mint, baseUnits: 50_000n });
    const sheet = sheetOf(
      input({
        summary: summary({ rentTo: elsewhere }),
        floatStays: true,
        floatAmount: amount,
      }),
    );
    const own = sheetOf(input());
    expect(sheet.rentTo).toBe(elsewhere);
    expect(sheet.floatStays).toBe(true);
    expect(sheet.floatAmount).toBe(amount);
    expect(own.rentTo).toBeNull();
    expect(own.floatStays).toBe(false);
    expect(JSON.stringify(sheet)).not.toContain('0.01');
  });
});

describe('choicesKept', () => {
  it('turns a switch off when the summary leaves that thing behind, and never turns one on', () => {
    const left: LeftBehind[] = [{ what: 'wrapped_sol', reason: 'not_asked' }];
    expect(choicesKept({ unwrapSol: true, closeTokenAccounts: true }, left)).toEqual({
      unwrapSol: false,
      closeTokenAccounts: true,
    });
    expect(choicesKept({ unwrapSol: false, closeTokenAccounts: false }, [])).toEqual({
      unwrapSol: false,
      closeTokenAccounts: false,
    });
  });
});

describe('summaryChanged', () => {
  it('ignores key order and notices a different fee', () => {
    const first = summary({
      observed: observed({
        movements: [
          { mint: USDC.mint, leaves: 0n, arrives: 2n },
          { mint: SOL.mint, leaves: 0n, arrives: 3n },
        ],
      }),
    });
    const reversed = summary({
      observed: observed({
        movements: [
          { mint: SOL.mint, leaves: 0n, arrives: 3n },
          { mint: USDC.mint, leaves: 0n, arrives: 2n },
        ],
      }),
    });
    expect(summaryChanged(first, reversed)).toBe(false);
    expect(summaryChanged(first, summary({ feeLamports: 9_000n, observed: first.observed }))).toBe(
      true,
    );
    expect(summaryChanged(first, summary({ continues: true, observed: first.observed }))).toBe(
      true,
    );
    expect(summaryChanged(first, summary({ operation: 'stop', observed: first.observed }))).toBe(
      true,
    );
    expect(summaryChanged(first, summary({ removedRoleIds: [1], observed: first.observed }))).toBe(
      true,
    );
    expect(
      summaryChanged(first, summary({ remainingRoleIds: [2], observed: first.observed })),
    ).toBe(true);
    expect(
      summaryChanged(
        summary({ removedRoleIds: [1, 2], observed: first.observed }),
        summary({ removedRoleIds: [2, 1], observed: first.observed }),
      ),
    ).toBe(false);
    expect(
      summaryChanged(
        first,
        summary({
          observed: {
            ...first.observed,
            deposits: { ...first.observed.deposits, intoOwnAccounts: 1n },
          },
        }),
      ),
    ).toBe(true);
    expect(
      summaryChanged(
        first,
        summary({
          observed: first.observed,
          stuck: [
            {
              mint: USDC.mint,
              decimals: USDC.decimals,
              amount: 1n,
              account: addressOf(8),
              reason: 'frozen',
            },
          ],
        }),
      ),
    ).toBe(true);
  });
});

describe('what the sheet offers', () => {
  it('lists a stuck token and says when another step follows', () => {
    const amount = 4n;
    const sheet = sheetOf(
      input({
        summary: summary({
          operation: 'stop',
          continues: true,
          stuck: [
            {
              mint: USDC.mint,
              decimals: USDC.decimals,
              amount,
              account: addressOf(8),
              reason: 'frozen',
            },
          ],
        }),
      }),
    );
    expect(sheet.happens).toBe('stop');
    expect(sheet.continues).toBe(true);
    expect(sheet.stays).toContainEqual({
      key: 'stuck',
      amount: formatTokenAmount({ mint: USDC.mint, baseUnits: amount }),
    });
  });

  it('hides confirm when the permit is stale or the fee is already short', () => {
    const fresh = sheetOf(input());
    const stale = sheetOf(input({ pastStale: true }));
    const short = sheetOf(
      input({
        summary: summary({
          observed: observed({ wallet: { lamportsBefore: 1n, lamportsAfter: 1n } }),
        }),
      }),
    );
    expect(fresh.feeShort).toBe(false);
    expect(fresh.offerConfirm).toBe(true);
    expect(stale.offerConfirm).toBe(false);
    expect(short.feeShort).toBe(true);
    expect(short.offerConfirm).toBe(false);
  });
});
