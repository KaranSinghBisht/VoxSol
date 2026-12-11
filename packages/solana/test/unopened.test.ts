// Anyone can work out a wallet's token addresses and send a few lamports to
// one that is not open yet. These hold that such dust never blocks a swap
// or a send, is never counted as the user's, and hides nothing.

import {
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import { createNoopSigner, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { SYSTEM_PROGRAM } from '../src/programs';
import {
  checkTransaction,
  toBalanceDiff,
  verifySwapOutcome,
  type SendApproval,
  type SwapApproval,
} from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { limit, price } from './helpers/instructions';
import { addMint, addTokenAccount, chainRpc, fund, newChain, wireOn } from './helpers/litesvm';
import { observeScenario, type AccountChange } from './helpers/scenario';
import { NO_TABLES, addressOf } from './helpers/transactions';

const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const STRANGER = addressOf(66);
const WALLET_SOL = addressOf(40);
const WALLET_USDC = addressOf(41);
const FRIEND_USDC = addressOf(43);
const FEE = 5_000n;
/** Just over an empty account's rent minimum: what dusting an address costs. */
const DUST = 900_000n;
/** More than a token account's whole deposit. */
const MUCH_DUST = RENT + 1_000n;

const usdc = (owner: Address, amount: bigint, extra: object = {}) =>
  tokenAccount({ mint: USDC_MINT, owner, amount, ...extra });
const wallet = (after: bigint): AccountChange => ({
  address: WALLET,
  before: walletAccount(ONE_SOL),
  after: walletAccount(after),
});

/** As the app observes: the wallet's own SOL and USDC addresses are always marked as the user's. */
async function observed(changes: readonly AccountChange[]) {
  const result = await observeScenario({
    wallet: WALLET,
    userTokenAccounts: [WALLET_SOL, WALLET_USDC],
    changes,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

describe('observeChange: lamports sent to an address before it is opened', () => {
  it('opens the user’s account, paying only what was missing', async () => {
    const change = await observed([
      wallet(ONE_SOL - 700n - (RENT - DUST) - FEE),
      { address: WALLET_USDC, before: walletAccount(DUST), after: usdc(WALLET, 41_000_000n) },
    ]);
    expect(change.authorityChanges).toEqual([]);
    expect(change.movements).toEqual([
      { mint: SOL_MINT, leaves: 700n, arrives: 0n },
      { mint: USDC_MINT, leaves: 0n, arrives: 41_000_000n },
    ]);
    expect(change.deposits.intoOwnAccounts).toBe(RENT - DUST);
    expect(change.deposits.openedOwnAccounts).toEqual([
      { address: WALLET_USDC, owner: WALLET, mint: USDC_MINT, lamports: RENT - DUST },
    ]);
  });

  it('opens a friend’s account, paying only what was missing', async () => {
    const change = await observed([
      wallet(ONE_SOL - (RENT - DUST) - FEE),
      { address: FRIEND_USDC, before: walletAccount(DUST), after: usdc(FRIEND, 5n) },
    ]);
    expect(change.deposits.openedForOthers).toEqual([
      { address: FRIEND_USDC, owner: FRIEND, mint: USDC_MINT, lamports: RENT - DUST },
    ]);
    expect(change.movements).toEqual([{ mint: SOL_MINT, leaves: RENT - DUST, arrives: 0n }]);
  });

  it('is no change at all while nobody opens it', async () => {
    const dusted = {
      address: WALLET_USDC,
      before: walletAccount(DUST),
      after: walletAccount(DUST),
    };
    const change = await observed([wallet(ONE_SOL - FEE), dusted]);
    expect(change.authorityChanges).toEqual([]);
    expect(change.closedAccounts).toEqual([]);
    expect(change.movements).toEqual([]);
  });

  it('closes nothing of the user’s when wrapped SOL opens there and closes again', async () => {
    const change = await observed([
      wallet(ONE_SOL + DUST - FEE),
      { address: WALLET_SOL, before: walletAccount(DUST), after: null },
    ]);
    expect(change.closedAccounts).toEqual([]);
    expect(change.movements).toEqual([]);
  });

  it.each([
    ['another owner', usdc(STRANGER, 5n), 'owner'],
    ['a delegate', usdc(WALLET, 5n, { delegate: STRANGER, delegatedAmount: 5n }), 'delegate'],
    ['a close authority', usdc(WALLET, 5n, { closeAuthority: STRANGER }), 'close_authority'],
    [
      'another program',
      { ...walletAccount(DUST), programOwner: STRANGER, data: new Uint8Array(8) },
      'program_owner',
    ],
  ] as const)('still sees it opened with %s', async (_label, after, change) => {
    const result = await observed([
      wallet(ONE_SOL - FEE),
      { address: WALLET_USDC, before: walletAccount(DUST), after },
    ]);
    expect(result.authorityChanges).toEqual([{ address: WALLET_USDC, change }]);
  });

  it('is not fooled by an account that merely looks empty', async () => {
    const held = { ...walletAccount(DUST), data: new Uint8Array(1) };
    const change = await observed([
      wallet(ONE_SOL - FEE),
      { address: WALLET_USDC, before: held, after: usdc(WALLET, 5n) },
    ]);
    expect(held.programOwner).toBe(SYSTEM_PROGRAM);
    expect(change.authorityChanges).toEqual([{ address: WALLET_USDC, change: 'program_owner' }]);
    expect(change.deposits.openedOwnAccounts).toEqual([]);
  });
});

describe('a swap with dust at the user’s unopened address', () => {
  const solToUsdc: SwapApproval = {
    kind: 'swap',
    wallet: WALLET,
    input: { token: 'SOL', maxAmount: 500_000_000n },
    output: { token: 'USDC', minAmount: 41_000_000n },
    maxFeesAndTips: 1_000_000n,
    maxAccountDeposit: RENT,
    maxRoutingFeeBps: 0,
  };
  const usdcToSol: SwapApproval = {
    ...solToUsdc,
    input: { token: 'USDC', maxAmount: 50_000_000n },
    output: { token: 'SOL', minAmount: 400_000_000n },
  };

  it('passes into a token the user never held', async () => {
    const change = await observed([
      wallet(ONE_SOL - 500_000_000n - (RENT - DUST) - FEE),
      { address: WALLET_USDC, before: walletAccount(DUST), after: usdc(WALLET, 41_200_000n) },
    ]);
    expect(verifySwapOutcome(change, solToUsdc)).toEqual({ ok: true, value: null });
  });

  it('passes into SOL, which opens and closes wrapped SOL on the way', async () => {
    const change = await observed([
      wallet(ONE_SOL + 410_000_000n + DUST - FEE),
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
      { address: WALLET_SOL, before: walletAccount(DUST), after: null },
    ]);
    expect(verifySwapOutcome(change, usdcToSol)).toEqual({ ok: true, value: null });
  });

  it('passes while wrapped SOL stays open over much dust, and states the other deposit whole', async () => {
    const change = await observed([
      wallet(ONE_SOL - 500_000_000n - RENT - FEE),
      { address: WALLET_USDC, before: null, after: usdc(WALLET, 41_200_000n) },
      {
        address: WALLET_SOL,
        before: walletAccount(MUCH_DUST),
        after: tokenAccount({ mint: SOL_MINT, owner: WALLET, amount: MUCH_DUST - RENT }),
      },
    ]);
    expect(verifySwapOutcome(change, solToUsdc)).toEqual({ ok: true, value: null });
    const diff = toBalanceDiff(
      change,
      { kind: 'swap', venue: 'Jupiter', output: { mint: USDC_MINT, minimum: 41_000_000n } },
      () => null,
    );
    expect(diff.accountDeposit).toMatchObject({ lamports: RENT, holder: 'you', mint: USDC_MINT });
  });

  it.each([
    ['one nobody has opened', null, walletAccount(DUST)],
    ['one already dusted', walletAccount(DUST), walletAccount(2n * DUST)],
    [
      'an account they already have',
      usdc(WALLET, 0n, { mint: SOL_MINT }),
      usdc(WALLET, 0n, { mint: SOL_MINT, lamports: RENT + DUST }),
    ],
  ])('refuses SOL left at another of the user’s addresses: %s', async (_label, before, after) => {
    const change = await observed([
      wallet(ONE_SOL - 500_000_000n - DUST - FEE),
      { address: WALLET_USDC, before: usdc(WALLET, 0n), after: usdc(WALLET, 41_200_000n) },
      { address: WALLET_SOL, before, after },
    ]);
    expect(change.deposits.intoOwnAccounts).toBe(DUST);
    expect(verifySwapOutcome(change, solToUsdc)).toEqual({
      ok: false,
      reason: 'unexpected_movement',
    });
  });

  it('never counts the dust as output: one lamport short is still refused', async () => {
    const change = await observed([
      wallet(ONE_SOL + 399_999_999n + DUST - FEE),
      { address: WALLET_USDC, before: usdc(WALLET, 50_000_000n), after: usdc(WALLET, 0n) },
      { address: WALLET_SOL, before: walletAccount(DUST), after: null },
    ]);
    expect(verifySwapOutcome(change, usdcToSol)).toEqual({ ok: false, reason: 'output_too_low' });
  });
});

describe('a send to a contact whose unopened address was dusted, on the real programs', () => {
  // Real wallets: addresses on the curve, which the recipient check requires.
  const SENDER = addressOf(11);
  const CONTACT = addressOf(12);
  const approval: SendApproval = {
    kind: 'send',
    wallet: SENDER,
    token: 'USDC',
    amount: 1_500_000n,
    recipient: CONTACT,
    maxNetworkFee: 100_000n,
    accountDeposit: RENT,
  };

  async function sendAfter(dust: bigint) {
    const svm = newChain();
    const signer = createNoopSigner(SENDER);
    fund(svm, SENDER, ONE_SOL);
    addMint(svm, USDC_MINT, 6, STRANGER);
    const source = await associatedTokenAddress(SENDER, USDC_MINT);
    const destination = await associatedTokenAddress(CONTACT, USDC_MINT);
    addTokenAccount(svm, source, { mint: USDC_MINT, owner: SENDER, amount: 10_000_000n });
    fund(svm, destination, dust);
    const wire = wireOn(svm, SENDER, [
      limit(60_000),
      price(10_000n),
      getCreateAssociatedTokenIdempotentInstruction({
        payer: signer,
        ata: destination,
        owner: CONTACT,
        mint: USDC_MINT,
      }),
      getTransferCheckedInstruction({
        source,
        mint: USDC_MINT,
        destination,
        authority: signer,
        amount: approval.amount,
        decimals: 6,
      }),
    ]);
    const rpc = chainRpc(svm);
    const checked = await checkTransaction(wire, approval, { loadLookupTables: NO_TABLES, rpc });
    if (!checked.ok) throw new Error(checked.reason);
    const diff = toBalanceDiff(
      checked.value.observed,
      { kind: 'send', contact: { kind: 'contact', name: 'Friend', address: CONTACT } },
      () => null,
    );
    return { destination, observed: checked.value.observed, deposit: diff.accountDeposit };
  }

  it('passes, and the preview states only what the user pays to open it', async () => {
    const { destination, observed: change, deposit } = await sendAfter(DUST);
    const lamports = RENT - DUST;
    expect(change.deposits.openedForOthers).toEqual([
      { address: destination, owner: CONTACT, mint: USDC_MINT, lamports },
    ]);
    expect(deposit).toEqual({ lamports, holder: 'recipient', mint: USDC_MINT, value: null });
  });

  it('passes with nothing to pay, and the preview states no deposit', async () => {
    const { observed: change, deposit } = await sendAfter(MUCH_DUST);
    expect(change.deposits.openedForOthers.map((each) => each.lamports)).toEqual([0n]);
    expect(deposit).toBeUndefined();
  });
});
