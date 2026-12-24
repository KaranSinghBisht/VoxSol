import type { Address } from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { FinalizedTransaction } from '@/features/chain/swap-reads';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { carriesSignature, feePaidBy, legsOf, transactionIdOf } from '../landed';
import { GAS_SPONSOR, swapWire } from './swap-fixtures';
import { signaturesOf } from './swap-paths';
import { landedOf, makeSwapWorld, signedBy, type SwapWorld } from './swap-world';

const FEE = 5_000n;
const RENT = 1_488_440n;
const SOL = 1_000_000_000n;

type Balance = NonNullable<FinalizedTransaction['meta']['preTokenBalances']>[number];

/** One token account: what the wallet, or someone else, held in it before and after. */
interface Holding {
  readonly token: TokenSymbol;
  readonly at: number;
  readonly before?: bigint;
  readonly after: bigint;
  readonly owner?: Address;
}

/** What the chain says a transaction did: lamports by account index, and token accounts. */
interface Did {
  readonly payer?: 'wallet' | 'jupiter';
  readonly lamports: Readonly<Record<number, readonly [before: bigint, after: bigint]>>;
  readonly tokens?: readonly Holding[];
}

const balance = (world: SwapWorld, each: Holding, amount: bigint): Balance => ({
  accountIndex: BigInt(each.at),
  mint: TOKENS[each.token].mint as Address,
  owner: each.owner ?? world.wallet.address,
  uiTokenAmount: { amount: amount.toString() },
});

/**
 * A landed transaction with these balances. The accounts are the wire's own:
 * the wallet is 0 when it pays, and the sponsor 0 and the wallet 1 otherwise.
 */
async function landed({ payer = 'wallet', lamports, tokens = [] }: Did) {
  const world = await makeSwapWorld({ payer });
  const wire = await signedBy(world, await swapWire(world.shape));
  const base = await landedOf(world, wire);
  const side = (which: 0 | 1) =>
    base.meta.preBalances.map((_, index) => lamports[index]?.[which] ?? 0n);
  const transaction: FinalizedTransaction = {
    ...base,
    meta: {
      ...base.meta,
      fee: FEE,
      preBalances: side(0),
      postBalances: side(1),
      preTokenBalances: tokens.flatMap((each) =>
        each.before === undefined ? [] : [balance(world, each, each.before)],
      ),
      postTokenBalances: tokens.map((each) => balance(world, each, each.after)),
    },
  };
  const legs = (from: TokenSymbol, to: TokenSymbol) =>
    legsOf(transaction, world.wallet.address, from, to);
  return { world, wire, transaction, legs };
}

describe('what a landed swap did to the wallet, from its own balances', () => {
  it('token for token: what left and what came, whoever paid the fee', async () => {
    const tokens = [
      { token: 'USDC', at: 2, before: 30n, after: 20n },
      { token: 'USDT', at: 3, before: 1n, after: 10n },
    ] as const;
    const own = await landed({
      lamports: { 0: [SOL, SOL - FEE], 2: [RENT, RENT], 3: [RENT, RENT] },
      tokens,
    });
    expect(own.legs('USDC', 'USDT')).toEqual({ gave: 10n, got: 9n, feePaid: FEE, deposit: 0n });
    const sponsored = await landed({
      payer: 'jupiter',
      lamports: { 0: [SOL, SOL - FEE], 1: [7n, 7n], 2: [RENT, RENT], 3: [RENT, RENT] },
      tokens,
    });
    expect(sponsored.legs('USDC', 'USDT')).toEqual({
      gave: 10n,
      got: 9n,
      feePaid: 0n,
      deposit: 0n,
    });
  });

  it('counts every account the wallet holds of a token, and nobody else’s', async () => {
    const { legs } = await landed({
      lamports: { 0: [SOL, SOL - FEE], 2: [RENT, RENT], 3: [RENT, RENT], 4: [RENT, RENT] },
      tokens: [
        { token: 'USDC', at: 2, before: 10n, after: 0n },
        { token: 'USDC', at: 4, before: 5n, after: 2n },
        { token: 'USDT', at: 3, before: 0n, after: 12n },
        { token: 'USDT', at: 5, before: 0n, after: 1_000n, owner: bytesAddress(77) },
      ],
    });
    expect(legs('USDC', 'USDT')).toMatchObject({ gave: 13n, got: 12n });
  });

  it('SOL given: without the network fee, or the rent of an account it opened', async () => {
    const gave = 100_000_000n;
    const { legs } = await landed({
      lamports: { 0: [SOL, SOL - gave - FEE - RENT], 3: [0n, RENT] },
      tokens: [{ token: 'USDC', at: 3, after: 20n }],
    });
    expect(legs('SOL', 'USDC')).toEqual({ gave, got: 20n, feePaid: FEE, deposit: RENT });
  });

  it('SOL received: whole, before the fee that came out of it', async () => {
    const got = 100_000_000n;
    const { legs } = await landed({
      lamports: { 0: [SOL, SOL + got - FEE], 2: [RENT, RENT] },
      tokens: [{ token: 'USDC', at: 2, before: 20n, after: 0n }],
    });
    expect(legs('USDC', 'SOL')).toEqual({ gave: 20n, got, feePaid: FEE, deposit: 0n });
  });

  it('SOL left as wrapped SOL is still the wallet’s, and only its account’s rent is a deposit', async () => {
    const wrapped = 40_000_000n;
    const { legs } = await landed({
      lamports: { 0: [SOL, SOL - RENT - FEE], 2: [RENT, RENT], 3: [0n, RENT + wrapped] },
      tokens: [
        { token: 'USDC', at: 2, before: 20n, after: 0n },
        { token: 'SOL', at: 3, after: wrapped },
      ],
    });
    expect(legs('USDC', 'SOL')).toEqual({ gave: 20n, got: wrapped, feePaid: FEE, deposit: RENT });
  });

  it('an account that was there before is no deposit, even one that grew', async () => {
    const { legs } = await landed({
      lamports: { 0: [SOL, SOL - FEE], 2: [RENT, RENT], 3: [1n, RENT] },
      tokens: [
        { token: 'USDC', at: 2, before: 20n, after: 0n },
        { token: 'USDT', at: 3, after: 19n },
      ],
    });
    expect(legs('USDC', 'USDT')).toMatchObject({ deposit: 0n });
  });

  it('rent Jupiter’s sponsor put in is not the wallet’s; its fee is not rent', async () => {
    const opened = (sponsorSpent: bigint, walletSpent: bigint) =>
      landed({
        payer: 'jupiter',
        lamports: {
          0: [SOL, SOL - sponsorSpent],
          1: [SOL, SOL - walletSpent],
          2: [RENT, RENT],
          3: [0n, RENT],
        },
        tokens: [
          { token: 'USDC', at: 2, before: 20n, after: 0n },
          { token: 'USDT', at: 3, after: 19n },
        ],
      });
    expect((await opened(FEE + RENT, 0n)).legs('USDC', 'USDT')).toMatchObject({ deposit: 0n });
    expect((await opened(FEE + 400n, RENT - 400n)).legs('USDC', 'USDT')).toMatchObject({
      deposit: RENT - 400n,
    });
    expect((await opened(FEE, RENT)).legs('USDC', 'USDT')).toMatchObject({ deposit: RENT });
    // A sponsor that ended with more than it began with paid for nothing.
    expect((await opened(-10n, RENT)).legs('USDC', 'USDT')).toMatchObject({ deposit: RENT });
  });

  it('says nothing when a leg did not move, moved the wrong way, or is not this wallet’s', async () => {
    const { transaction, legs } = await landed({
      lamports: { 0: [SOL, SOL - FEE], 2: [RENT, RENT], 3: [RENT, RENT] },
      tokens: [
        { token: 'USDC', at: 2, before: 30n, after: 20n },
        { token: 'USDT', at: 3, before: 5n, after: 5n },
      ],
    });
    expect(legs('USDC', 'USDT')).toBeNull();
    expect(legs('USDT', 'USDC')).toBeNull();
    expect(legs('SOL', 'USDC')).toBeNull();
    expect(legsOf(transaction, bytesAddress(5), 'USDC', 'USDT')).toBeNull();
    const garbled: FinalizedTransaction = { ...transaction, transaction: ['AAAA', 'base64'] };
    expect(legsOf(garbled, bytesAddress(5), 'USDC', 'USDT')).toBeNull();
  });
});

describe('whose transaction it is', () => {
  it('is named by its fee payer’s signature, and pays the fee from that account', async () => {
    const { world, wire, transaction } = await landed({ lamports: {} });
    const wallet = world.wallet.address;
    const [own = ''] = signaturesOf(wire);
    expect(transactionIdOf(transaction)).toBe(own);
    expect([feePaidBy(transaction, wallet), feePaidBy(transaction, GAS_SPONSOR)]).toEqual([
      FEE,
      0n,
    ]);
    const sponsored = await landed({ payer: 'jupiter', lamports: {} });
    expect(transactionIdOf(sponsored.transaction)).toBeNull();
    expect(feePaidBy(sponsored.transaction, sponsored.world.wallet.address)).toBe(0n);
  });

  it('is the wallet’s own only when the wallet’s own signature is in it', async () => {
    const { world, wire, transaction } = await landed({ payer: 'jupiter', lamports: {} });
    const [, own = ''] = signaturesOf(wire);
    const other = await landed({ payer: 'jupiter', lamports: {} });
    const [, theirs = ''] = signaturesOf(other.wire);
    const wallet = world.wallet.address;
    expect(carriesSignature(transaction, wallet, own)).toBe(true);
    expect(carriesSignature(transaction, wallet, theirs)).toBe(false);
    expect(carriesSignature(transaction, GAS_SPONSOR, own)).toBe(false);
    const garbled: FinalizedTransaction = { ...transaction, transaction: ['AAAA', 'base64'] };
    expect([carriesSignature(garbled, wallet, own), transactionIdOf(garbled)]).toEqual([
      false,
      null,
    ]);
  });
});
