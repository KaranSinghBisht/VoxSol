import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
} from '@solana-program/token';
import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_GAS_SPONSOR } from '../src/programs';
import { checkTransaction, type SwapApproval } from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { limit, price } from './helpers/instructions';
import { routeV2 } from './helpers/routes';
import { scriptedRpc, type AccountChange } from './helpers/scenario';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

const WALLET = addressOf(1);
const ATTACKER = addressOf(66);
const signer = createNoopSigner(WALLET);
const CAP = 1_000_000n;
/** One signature (5,000) and 300,000 units at 1,000 micro-lamports (300). */
const FEE = 5_300n;
/** What the cap leaves for transfers after the fee. */
const ALLOWANCE = CAP - FEE;

type Token = SwapApproval['input']['token'];

interface Direction {
  readonly name: string;
  readonly input: Token;
  readonly output: Token;
  readonly inAmount: bigint;
  readonly out: bigint;
}

const DIRECTIONS: readonly Direction[] = [
  { name: 'SOL as input', input: 'SOL', output: 'USDC', inAmount: 500_000_000n, out: 41_000_000n },
  { name: 'SOL as output', input: 'USDC', output: 'SOL', inAmount: 50_000_000n, out: 400_000_000n },
  { name: 'neither', input: 'USDC', output: 'USDT', inAmount: 50_000_000n, out: 49_900_000n },
];

const MINTS: Readonly<Record<Token, Address>> = { SOL: SOL_MINT, USDC: USDC_MINT, USDT: USDT_MINT };

function approvalFor(direction: Direction): SwapApproval {
  return {
    kind: 'swap',
    wallet: WALLET,
    input: { token: direction.input, maxAmount: direction.inAmount },
    output: { token: direction.output, minAmount: direction.out },
    maxFeesAndTips: CAP,
    maxAccountDeposit: 0n,
    maxRoutingFeeBps: 0,
    counterparties: [],
  };
}

async function accountsOf(direction: Direction) {
  const [input, output, wsol] = await Promise.all([
    associatedTokenAddress(WALLET, MINTS[direction.input]),
    associatedTokenAddress(WALLET, MINTS[direction.output]),
    associatedTokenAddress(WALLET, SOL_MINT),
  ]);
  return { input, output, wsol };
}

/**
 * A route for `direction` with `extra` instructions after it, and the
 * outcome the simulation reports: the input leaves, the minimum arrives,
 * and `paidOut` more SOL leaves the wallet.
 */
async function check(direction: Direction, extra: readonly Instruction[], paidOut = 0n) {
  const a = await accountsOf(direction);
  const route = routeV2(
    {
      authority: WALLET,
      source: a.input,
      destination: a.output,
      sourceMint: MINTS[direction.input],
      destinationMint: MINTS[direction.output],
    },
    { inAmount: direction.inAmount, quotedOutAmount: direction.out, slippageBps: 0 },
  );
  const instructions = [limit(300_000), price(1_000n), route, ...extra];
  const solIn = direction.input === 'SOL' ? direction.inAmount : 0n;
  // When SOL is the output, the route delivers enough that the minimum still arrives after any payment.
  const solOut = direction.output === 'SOL' ? direction.out + paidOut : 0n;
  const changes: AccountChange[] = [
    {
      address: WALLET,
      before: walletAccount(ONE_SOL),
      after: walletAccount(ONE_SOL - solIn + solOut - FEE - paidOut),
    },
  ];
  if (direction.input !== 'SOL') {
    const mint = MINTS[direction.input];
    changes.push({
      address: a.input,
      before: tokenAccount({ mint, owner: WALLET, amount: direction.inAmount }),
      after: tokenAccount({ mint, owner: WALLET, amount: 0n }),
    });
  }
  if (direction.output !== 'SOL') {
    const mint = MINTS[direction.output];
    changes.push({
      address: a.output,
      before: tokenAccount({ mint, owner: WALLET, amount: 0n }),
      after: tokenAccount({ mint, owner: WALLET, amount: direction.out }),
    });
  }
  const result = await checkTransaction(wireOf(WALLET, instructions), approvalFor(direction), {
    loadLookupTables: NO_TABLES,
    rpc: scriptedRpc(changes),
  });
  return result.ok ? 'passes' : result.reason;
}

const toSponsor = (amount: bigint) =>
  getTransferSolInstruction({ source: signer, destination: JUPITER_GAS_SPONSOR, amount });

describe('a swap’s transfers to anyone else stay under the fee-and-tip cap', () => {
  describe.each(DIRECTIONS)('with $name', (direction) => {
    it('passes the route alone', async () => {
      expect(await check(direction, [])).toBe('passes');
    });

    it('passes a transfer to Jupiter’s gas sponsor up to the cap less the fee', async () => {
      expect(await check(direction, [toSponsor(ALLOWANCE)], ALLOWANCE)).toBe('passes');
    });

    it('refuses one lamport more', async () => {
      expect(await check(direction, [toSponsor(ALLOWANCE + 1n)], ALLOWANCE + 1n)).toBe(
        'fee_too_high',
      );
    });

    it('refuses a transfer to an attacker, however small', async () => {
      const theft = getTransferSolInstruction({
        source: signer,
        destination: ATTACKER,
        amount: 1n,
      });
      expect(await check(direction, [theft], 1n)).toBe('unexpected_movement');
    });

    it('refuses an account opened for an attacker', async () => {
      const theirs = await associatedTokenAddress(ATTACKER, MINTS[direction.output]);
      const create = getCreateAssociatedTokenIdempotentInstruction({
        payer: signer,
        ata: theirs,
        owner: ATTACKER,
        mint: MINTS[direction.output],
      });
      expect(await check(direction, [create])).toBe('unexpected_movement');
    });
  });
});

describe('the other instructions around a route', () => {
  const [solIn, solOut, neither] = DIRECTIONS as [Direction, Direction, Direction];

  it('passes the wallet’s own accounts opened, wrapped and closed', async () => {
    const a = await accountsOf(solIn);
    const extra = [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: signer,
        ata: a.output,
        owner: WALLET,
        mint: USDC_MINT,
      }),
      getTransferSolInstruction({ source: signer, destination: a.wsol, amount: solIn.inAmount }),
      getSyncNativeInstruction({ account: a.wsol }),
      getCloseAccountInstruction({ account: a.wsol, destination: WALLET, owner: signer }),
    ];
    expect(await check(solIn, extra)).toBe('passes');
  });

  it('refuses wrapping SOL when SOL is not the input', async () => {
    const a = await accountsOf(neither);
    const wrap = getTransferSolInstruction({ source: signer, destination: a.wsol, amount: 1n });
    expect(await check(neither, [wrap], 1n)).toBe('unexpected_movement');
  });

  it('refuses closing the wrapped SOL account to someone else', async () => {
    const a = await accountsOf(solOut);
    const close = getCloseAccountInstruction({
      account: a.wsol,
      destination: ATTACKER,
      owner: signer,
    });
    expect(await check(solOut, [close])).toBe('account_closed');
  });

  it('refuses closing any account but the wrapped SOL one', async () => {
    const a = await accountsOf(neither);
    const close = getCloseAccountInstruction({
      account: a.input,
      destination: WALLET,
      owner: signer,
    });
    expect(await check(neither, [close])).toBe('account_closed');
  });

  it('refuses syncing an account that is not the wallet’s wrapped SOL', async () => {
    expect(await check(solIn, [getSyncNativeInstruction({ account: ATTACKER })])).toBe(
      'instruction_not_allowed',
    );
  });

  it('refuses opening the wallet’s account for a token the swap doesn’t use', async () => {
    const usdt = await associatedTokenAddress(WALLET, USDT_MINT);
    const create = getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: usdt,
      owner: WALLET,
      mint: USDT_MINT,
    });
    expect(await check(solIn, [create])).toBe('unexpected_movement');
  });
});
