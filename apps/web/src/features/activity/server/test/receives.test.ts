import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { TokenBalance } from '@/features/chain/server/server-history';
import { addressOf } from '@/server/test/support/test-wallet';
import { classifyTransaction } from '../receives';
import { transaction } from './fixtures';

const MINTS = { SOL: TOKENS.SOL.mint, USDC: TOKENS.USDC.mint, USDT: TOKENS.USDT.mint };
const WALLET = addressOf(1);
const SENDER = addressOf(2);
const OTHER = addressOf(3);
const WALLET_USDC = addressOf(11);
const SENDER_USDC = addressOf(12);
const SYSTEM = '11111111111111111111111111111111';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SCAM_MINT = addressOf(99);

function usdc(
  accountIndex: number,
  owner: string,
  amount: bigint,
  mint = MINTS.USDC,
): TokenBalance {
  return { accountIndex, mint, owner, amount };
}

/** A SOL transfer from SENDER, who signs and pays the fee, to WALLET. */
function solTransfer(lamports: bigint) {
  return transaction({
    accounts: [SENDER, WALLET, SYSTEM],
    preBalances: [10_000_000n, 5_000_000n, 1n],
    postBalances: [10_000_000n - lamports - 5_000n, 5_000_000n + lamports, 1n],
  });
}

/** A USDC transfer from SENDER's account to WALLET's, SENDER signing and paying. */
function usdcTransfer(amount: bigint, opensAccount = false) {
  return transaction({
    accounts: [SENDER, SENDER_USDC, WALLET_USDC, WALLET, TOKEN_PROGRAM],
    preTokenBalances: [
      usdc(1, SENDER, 50_000_000n),
      ...(opensAccount ? [] : [usdc(2, WALLET, 7n)]),
    ],
    postTokenBalances: [
      usdc(1, SENDER, 50_000_000n - amount),
      usdc(2, WALLET, (opensAccount ? 0n : 7n) + amount),
    ],
  });
}

const received = (token: 'SOL' | 'USDC' | 'USDT', amount: bigint, counterparty: string | null) => ({
  kind: 'receive',
  legs: [{ direction: 'in', token, amount }],
  counterparty,
  fee: null,
});

describe('classifyTransaction: receives', () => {
  it('reads a SOL receive from the balances, with the sender whose balance fell most', () => {
    expect(classifyTransaction(solTransfer(2_000_000n), WALLET, MINTS)).toEqual(
      received('SOL', 2_000_000n, SENDER),
    );
  });

  it('reads a USDC receive into the wallet’s token account, also when the sender opens it', () => {
    for (const opens of [false, true]) {
      expect(classifyTransaction(usdcTransfer(1_500_000n, opens), WALLET, MINTS)).toEqual(
        received('USDC', 1_500_000n, SENDER),
      );
    }
  });

  it('skips a failed transaction', () => {
    expect(classifyTransaction({ ...solTransfer(1_000n), failed: true }, WALLET, MINTS)).toEqual({
      kind: 'failed',
    });
  });

  it('reads a transfer of nothing as a receive of 0 from no named sender', () => {
    const zeroUsdc = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 5n), usdc(2, WALLET, 7n)],
      postTokenBalances: [usdc(1, SENDER, 5n), usdc(2, WALLET, 7n)],
    });
    expect(classifyTransaction(zeroUsdc, WALLET, MINTS)).toEqual(received('USDC', 0n, null));
    expect(classifyTransaction(solTransfer(0n), WALLET, MINTS)).toEqual(received('SOL', 0n, null));
    const zeroUsdt = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, WALLET, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 5n, MINTS.USDT), usdc(2, WALLET, 7n, MINTS.USDT)],
      postTokenBalances: [usdc(1, SENDER, 5n, MINTS.USDT), usdc(2, WALLET, 7n, MINTS.USDT)],
    });
    expect(classifyTransaction(zeroUsdt, WALLET, MINTS)).toEqual(received('USDT', 0n, null));
  });

  it('reads a transaction that only names the wallet the same way, whatever others moved in it', () => {
    for (const mint of [MINTS.USDC, SCAM_MINT]) {
      const between = transaction({
        accounts: [SENDER, SENDER_USDC, addressOf(13), WALLET, TOKEN_PROGRAM],
        preTokenBalances: [usdc(1, SENDER, 5n, mint), usdc(2, OTHER, 0n, mint)],
        postTokenBalances: [usdc(1, SENDER, 0n, mint), usdc(2, OTHER, 5n, mint)],
      });
      expect(classifyTransaction(between, WALLET, MINTS)).toEqual(received('SOL', 0n, null));
    }
  });

  it('skips a transaction that moved only a token outside the beta', () => {
    const scam = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, WALLET, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 100n, SCAM_MINT)],
      postTokenBalances: [usdc(1, SENDER, 0n, SCAM_MINT), usdc(2, WALLET, 100n, SCAM_MINT)],
    });
    expect(classifyTransaction(scam, WALLET, MINTS)).toEqual({ kind: 'other_token' });
  });

  it('counts wrapped SOL into the wallet as SOL', () => {
    const wrapped = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 3_000_000n, MINTS.SOL)],
      postTokenBalances: [usdc(1, SENDER, 0n, MINTS.SOL), usdc(2, WALLET, 3_000_000n, MINTS.SOL)],
    });
    expect(classifyTransaction(wrapped, WALLET, MINTS)).toEqual(
      received('SOL', 3_000_000n, SENDER),
    );
  });

  it('names the person who sent wrapped SOL, not the account it was in', () => {
    // On chain the lamports in a wrapped SOL account move with its token amount,
    // so the two would tie. One of these sorts before the sender and one after.
    const accounts = [addressOf(15), addressOf(12)];
    expect([...accounts, SENDER].sort()).toEqual([accounts[0], SENDER, accounts[1]]);
    for (const account of accounts) {
      const wrapped = transaction({
        accounts: [OTHER, account, WALLET_USDC, TOKEN_PROGRAM],
        preBalances: [10_000_000n, 5_039_280n, 2_039_280n, 1n],
        postBalances: [9_995_000n, 2_039_280n, 5_039_280n, 1n],
        preTokenBalances: [usdc(1, SENDER, 3_000_000n, MINTS.SOL), usdc(2, WALLET, 0n, MINTS.SOL)],
        postTokenBalances: [usdc(1, SENDER, 0n, MINTS.SOL), usdc(2, WALLET, 3_000_000n, MINTS.SOL)],
      });
      expect(classifyTransaction(wrapped, WALLET, MINTS)).toEqual(
        received('SOL', 3_000_000n, SENDER),
      );
    }
  });

  it('never names another account of the user’s as the other side', () => {
    const mine = new Set([SENDER]);
    expect(classifyTransaction(solTransfer(2_000_000n), WALLET, MINTS, mine)).toEqual(
      received('SOL', 2_000_000n, null),
    );
  });

  it('names no sender when the legs came from different addresses', () => {
    const both = transaction({
      accounts: [SENDER, OTHER, WALLET, SENDER_USDC, WALLET_USDC, SYSTEM],
      preBalances: [10_000_000n, 10_000_000n, 0n, 1n, 1n, 1n],
      postBalances: [9_995_000n, 8_000_000n, 2_000_000n, 1n, 1n, 1n],
      preTokenBalances: [usdc(3, SENDER, 10n), usdc(4, WALLET, 0n)],
      postTokenBalances: [usdc(3, SENDER, 0n), usdc(4, WALLET, 10n)],
      signerCount: 2,
    });
    expect(classifyTransaction(both, WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [
        { direction: 'in', token: 'SOL', amount: 2_000_000n },
        { direction: 'in', token: 'USDC', amount: 10n },
      ],
      counterparty: null,
      fee: null,
    });
  });
});

describe('classifyTransaction: what left the wallet outside VoxSol', () => {
  it('lists a send the wallet signed elsewhere, its fee apart from what it sent', () => {
    const signedElsewhere = transaction({
      accounts: [WALLET, SENDER, SYSTEM],
      preBalances: [10_000_000n, 0n, 1n],
      postBalances: [8_995_000n, 1_000_000n, 1n],
    });
    expect(classifyTransaction(signedElsewhere, WALLET, MINTS)).toEqual({
      kind: 'outside',
      legs: [{ direction: 'out', token: 'SOL', amount: 1_000_000n }],
      counterparty: SENDER,
      fee: 5_000n,
    });
  });

  it('lists anything the wallet signed outside VoxSol, even when only something arrived', () => {
    // Another account pays the fee; the wallet signs, and USDC comes in.
    const signedClaim = transaction({
      accounts: [SENDER, WALLET, SENDER_USDC, WALLET_USDC],
      signerCount: 2,
      preTokenBalances: [usdc(2, SENDER, 500_000n), usdc(3, WALLET, 0n)],
      postTokenBalances: [usdc(2, SENDER, 0n), usdc(3, WALLET, 500_000n)],
    });
    expect(classifyTransaction(signedClaim, WALLET, MINTS)).toEqual({
      kind: 'outside',
      legs: [{ direction: 'in', token: 'USDC', amount: 500_000n }],
      counterparty: null,
      fee: null,
    });
  });

  it('lists a drain by a delegate, which the wallet never signed', () => {
    const drained = transaction({
      accounts: [OTHER, WALLET_USDC, SENDER_USDC, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, WALLET, 10_000_000n), usdc(2, OTHER, 0n)],
      postTokenBalances: [usdc(1, WALLET, 0n), usdc(2, OTHER, 10_000_000n)],
    });
    expect(classifyTransaction(drained, WALLET, MINTS)).toEqual({
      kind: 'outside',
      legs: [{ direction: 'out', token: 'USDC', amount: 10_000_000n }],
      counterparty: OTHER,
      fee: null,
    });
  });

  it('lists a swap made elsewhere both ways, with no fee when another account paid it', () => {
    const gasless = transaction({
      accounts: [SENDER, WALLET, SENDER_USDC, WALLET_USDC],
      signerCount: 2,
      preBalances: [50_000_000n, 9_000_000n, 1n, 1n],
      postBalances: [50_995_000n, 8_000_000n, 1n, 1n],
      preTokenBalances: [usdc(2, SENDER, 500_000n), usdc(3, WALLET, 0n)],
      postTokenBalances: [usdc(2, SENDER, 400_000n), usdc(3, WALLET, 100_000n)],
    });
    expect(classifyTransaction(gasless, WALLET, MINTS)).toEqual({
      kind: 'outside',
      legs: [
        { direction: 'out', token: 'SOL', amount: 1_000_000n },
        { direction: 'in', token: 'USDC', amount: 100_000n },
      ],
      counterparty: SENDER,
      fee: null,
    });
  });

  it('never names the wallet itself as the sender', () => {
    // Wrapped SOL from two senders while the wallet's own lamports fall: the
    // wallet's fall is the largest, but it is no counterparty.
    const split = transaction({
      accounts: [SENDER, OTHER, WALLET, SENDER_USDC, WALLET_USDC],
      signerCount: 2,
      preBalances: [10_000_000n, 10_000_000n, 9_000_000n, 1n, 1n],
      postBalances: [10_000_000n, 10_000_000n, 3_000_000n, 1n, 1n],
      preTokenBalances: [
        usdc(3, SENDER, 4_000_000n, MINTS.SOL),
        usdc(1, OTHER, 3_000_000n, MINTS.SOL),
      ],
      postTokenBalances: [
        usdc(3, SENDER, 0n, MINTS.SOL),
        usdc(1, OTHER, 0n, MINTS.SOL),
        usdc(4, WALLET, 7_000_000n, MINTS.SOL),
      ],
    });
    expect(classifyTransaction(split, WALLET, MINTS)).toEqual(received('SOL', 1_000_000n, SENDER));
  });
});
