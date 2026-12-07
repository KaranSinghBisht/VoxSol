import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
} from '@solana-program/token';
import { AccountRole, createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_AGGREGATOR_V6, JUPITER_ORDER_ENGINE } from '../src/programs';
import { checkTransaction, type SwapApproval } from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { hex, limit, price } from './helpers/instructions';
import { scriptedRpc, type AccountChange } from './helpers/scenario';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

const WALLET = addressOf(1);
const MAKER = addressOf(70);
const SPONSOR = addressOf(71);
const POOL = addressOf(72);
const FEE = 5_000n;
const signer = createNoopSigner(WALLET);

const APPROVAL: SwapApproval = {
  kind: 'swap',
  wallet: WALLET,
  input: { token: 'SOL', maxAmount: 500_000_000n },
  output: { token: 'USDC', minAmount: 41_000_000n },
  maxFeesAndTips: 1_000_000n,
  maxAccountDeposit: RENT,
  counterparties: [],
};

/** Instruction accounts: the named ones as given, padded with pool accounts the route reads. */
function accountsFor(named: readonly { address: Address; role: AccountRole }[], total: number) {
  const pad = Array.from({ length: total - named.length }, (_, index) => ({
    address: addressOf(110 + index),
    role: AccountRole.READONLY,
  }));
  return [...named, ...pad];
}

/** A Metis route that wraps SOL, swaps it for USDC and closes the wrapped SOL account. */
async function metisSwap(): Promise<{ instructions: Instruction[]; usdc: Address }> {
  const [wsol, usdc] = await Promise.all([
    associatedTokenAddress(WALLET, SOL_MINT),
    associatedTokenAddress(WALLET, USDC_MINT),
  ]);
  const route: Instruction = {
    programAddress: JUPITER_AGGREGATOR_V6,
    accounts: accountsFor(
      [
        { address: WALLET, role: AccountRole.READONLY_SIGNER },
        { address: wsol, role: AccountRole.WRITABLE },
        { address: usdc, role: AccountRole.WRITABLE },
        { address: POOL, role: AccountRole.WRITABLE },
      ],
      12,
    ),
    data: Uint8Array.from([...hex('bb64facc31c4af14'), ...new Array<number>(30).fill(0)]),
  };
  const instructions = [
    limit(300_000),
    price(1_000n),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: wsol,
      owner: WALLET,
      mint: SOL_MINT,
    }),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: usdc,
      owner: WALLET,
      mint: USDC_MINT,
    }),
    getTransferSolInstruction({ source: signer, destination: wsol, amount: 500_000_000n }),
    getSyncNativeInstruction({ account: wsol }),
    route,
    getCloseAccountInstruction({ account: wsol, destination: WALLET, owner: signer }),
  ];
  return { instructions, usdc };
}

/** What the route does on chain: 0.5 SOL out, the USDC account opened with 41.2 USDC. */
function metisOutcome(usdc: Address, received = 41_200_000n): AccountChange[] {
  const priority = 300n;
  return [
    {
      address: WALLET,
      before: walletAccount(ONE_SOL),
      after: walletAccount(ONE_SOL - 500_000_000n - RENT - FEE - priority),
    },
    {
      address: usdc,
      before: null,
      after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: received }),
    },
  ];
}

/** A JupiterZ fill: the taker (the wallet) and the market maker sign; the maker pays the fee. */
function fill(): Instruction {
  return {
    programAddress: JUPITER_ORDER_ENGINE,
    accounts: accountsFor(
      [
        { address: WALLET, role: AccountRole.WRITABLE_SIGNER },
        { address: MAKER, role: AccountRole.WRITABLE_SIGNER },
      ],
      11,
    ),
    data: Uint8Array.from([
      ...hex('a860b7a35c0a28a0'),
      ...new Array<number>(24).fill(0),
      10,
      0,
      0,
      0,
      0,
    ]),
  };
}

async function reasonFor(wire: string, approval: SwapApproval, changes: readonly AccountChange[]) {
  const result = await checkTransaction(wire, approval, {
    loadLookupTables: NO_TABLES,
    rpc: scriptedRpc(changes),
  });
  return result.ok ? 'passes' : result.reason;
}

describe('checkTransaction: swaps', () => {
  it('passes a Metis route that wraps and unwraps SOL', async () => {
    const { instructions, usdc } = await metisSwap();
    expect(await reasonFor(wireOf(WALLET, instructions), APPROVAL, metisOutcome(usdc))).toBe(
      'passes',
    );
  });

  it('refuses the same route when one unit under the minimum arrives', async () => {
    const { instructions, usdc } = await metisSwap();
    expect(
      await reasonFor(wireOf(WALLET, instructions), APPROVAL, metisOutcome(usdc, 40_999_999n)),
    ).toBe('output_too_low');
  });

  it('refuses the route with a System Assign of the wallet added', async () => {
    const { instructions, usdc } = await metisSwap();
    const assign: Instruction = {
      programAddress: '11111111111111111111111111111111' as Address,
      accounts: [{ address: WALLET, role: AccountRole.WRITABLE_SIGNER }],
      data: Uint8Array.from([1, 0, 0, 0, ...new Array<number>(32).fill(9)]),
    };
    expect(
      await reasonFor(wireOf(WALLET, [...instructions, assign]), APPROVAL, metisOutcome(usdc)),
    ).toBe('instruction_not_allowed');
  });

  const usdcForSol: SwapApproval = {
    ...APPROVAL,
    input: { token: 'USDC', maxAmount: 50_000_000n },
    output: { token: 'SOL', minAmount: 400_000_000n },
  };
  const rfqOutcome = async (): Promise<AccountChange[]> => {
    const usdc = await associatedTokenAddress(WALLET, USDC_MINT);
    return [
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL + 410_000_000n),
      },
      {
        address: usdc,
        before: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 50_000_000n }),
        after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 0n }),
      },
    ];
  };

  it('passes a JupiterZ fill whose named market maker pays the fee and has not signed', async () => {
    const approval = { ...usdcForSol, counterparties: [{ address: MAKER, mayPayFee: true }] };
    expect(await reasonFor(wireOf(MAKER, [fill()]), approval, await rfqOutcome())).toBe('passes');
  });

  it('refuses the same fill when the market maker is not named', async () => {
    expect(await reasonFor(wireOf(MAKER, [fill()]), usdcForSol, await rfqOutcome())).toBe(
      'unexpected_fee_payer',
    );
  });

  it('refuses a market maker named for a different address', async () => {
    const approval = { ...usdcForSol, counterparties: [{ address: SPONSOR, mayPayFee: true }] };
    expect(await reasonFor(wireOf(MAKER, [fill()]), approval, await rfqOutcome())).toBe(
      'unexpected_fee_payer',
    );
  });
});
