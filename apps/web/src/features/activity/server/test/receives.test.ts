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

describe('classifyTransaction', () => {
  it('reads a SOL receive from the balances, with the sender whose balance fell most', () => {
    expect(classifyTransaction(solTransfer(2_000_000n), WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [{ token: 'SOL', amount: 2_000_000n }],
      sender: SENDER,
    });
  });

  it('reads a USDC receive into the wallet’s token account, also when the sender opens it', () => {
    for (const opens of [false, true]) {
      expect(classifyTransaction(usdcTransfer(1_500_000n, opens), WALLET, MINTS)).toEqual({
        kind: 'receive',
        legs: [{ token: 'USDC', amount: 1_500_000n }],
        sender: SENDER,
      });
    }
  });

  it('treats anything the wallet signed as its own, never a receive', () => {
    const own = transaction({
      accounts: [WALLET, SENDER, SYSTEM],
      preBalances: [10_000_000n, 0n, 1n],
      postBalances: [8_995_000n, 1_000_000n, 1n],
    });
    expect(classifyTransaction(own, WALLET, MINTS)).toEqual({ kind: 'own' });
    // A second signer counts too, as when another account pays the fee.
    const cosigned = { ...solTransfer(1n), accounts: [SENDER, WALLET, SYSTEM], signerCount: 2 };
    expect(classifyTransaction(cosigned, WALLET, MINTS)).toEqual({ kind: 'own' });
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
    expect(classifyTransaction(zeroUsdc, WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [{ token: 'USDC', amount: 0n }],
      sender: null,
    });
    expect(classifyTransaction(solTransfer(0n), WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [{ token: 'SOL', amount: 0n }],
      sender: null,
    });
  });

  it('skips a transaction that moved only a token outside the beta', () => {
    const scam = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, WALLET, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 100n, SCAM_MINT)],
      postTokenBalances: [usdc(1, SENDER, 0n, SCAM_MINT), usdc(2, WALLET, 100n, SCAM_MINT)],
    });
    expect(classifyTransaction(scam, WALLET, MINTS)).toEqual({ kind: 'other_token' });
  });

  it('never reads a fall in the wallet’s balance it did not sign as a receive', () => {
    const drained = transaction({
      accounts: [OTHER, WALLET_USDC, SENDER_USDC, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, WALLET, 10n), usdc(2, OTHER, 0n)],
      postTokenBalances: [usdc(1, WALLET, 0n), usdc(2, OTHER, 10n)],
    });
    expect(classifyTransaction(drained, WALLET, MINTS)).toEqual({ kind: 'other' });
  });

  it('counts wrapped SOL into the wallet as SOL', () => {
    const wrapped = transaction({
      accounts: [SENDER, SENDER_USDC, WALLET_USDC, TOKEN_PROGRAM],
      preTokenBalances: [usdc(1, SENDER, 3_000_000n, MINTS.SOL)],
      postTokenBalances: [usdc(1, SENDER, 0n, MINTS.SOL), usdc(2, WALLET, 3_000_000n, MINTS.SOL)],
    });
    expect(classifyTransaction(wrapped, WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [{ token: 'SOL', amount: 3_000_000n }],
      sender: SENDER,
    });
  });

  it('never names the wallet itself as the sender', () => {
    // Wrapped SOL from two senders while the wallet's own lamports fall: the
    // wallet's fall is the largest, but the sender is the larger of the two.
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
    expect(classifyTransaction(split, WALLET, MINTS)).toEqual({
      kind: 'receive',
      legs: [{ token: 'SOL', amount: 1_000_000n }],
      sender: SENDER,
    });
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
        { token: 'SOL', amount: 2_000_000n },
        { token: 'USDC', amount: 10n },
      ],
      sender: null,
    });
  });
});
