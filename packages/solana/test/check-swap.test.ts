import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getSyncNativeInstruction,
} from '@solana-program/token';
import {
  AccountRole,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  getBase64EncodedWireTransaction,
  type Address,
  type Instruction,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { JUPITER_GAS_SPONSOR, JUPITER_ORDER_ENGINE } from '../src/programs';
import { checkTransaction, type SwapApproval } from '../src/verify/index';
import {
  ONE_SOL,
  SOL_MINT,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { limit, price } from './helpers/instructions';
import {
  fillInstruction,
  routeV2,
  sharedRouteV2,
  type RouteArgsInput,
  type RouteParties,
} from './helpers/routes';
import { scriptedRpc, type AccountChange } from './helpers/scenario';
import { NO_TABLES, addressOf, messageOf, tablesLoader, wireOf } from './helpers/transactions';

const WALLET = addressOf(1);
const MAKER = addressOf(70);
const ATTACKER = addressOf(66);
const FEE = 5_000n;
const signer = createNoopSigner(WALLET);

const APPROVAL: SwapApproval = {
  kind: 'swap',
  wallet: WALLET,
  input: { token: 'SOL', maxAmount: 500_000_000n },
  output: { token: 'USDC', minAmount: 41_000_000n },
  maxFeesAndTips: 1_000_000n,
  maxAccountDeposit: RENT,
  maxRoutingFeeBps: 10,
};

/** A floor of floor(41,500,000 × 9,900 / 10,000) = 41,085,000, then 10 bps off: 41,043,915. */
const HONEST_ARGS: RouteArgsInput = {
  inAmount: 500_000_000n,
  quotedOutAmount: 41_500_000n,
  slippageBps: 100,
  platformFeeBps: 10,
};

interface Accounts {
  readonly wsol: Address;
  readonly usdc: Address;
}

async function accounts(): Promise<Accounts> {
  const [wsol, usdc] = await Promise.all([
    associatedTokenAddress(WALLET, SOL_MINT),
    associatedTokenAddress(WALLET, USDC_MINT),
  ]);
  return { wsol, usdc };
}

const parties = (a: Accounts, overrides: Partial<RouteParties> = {}): RouteParties => ({
  authority: WALLET,
  source: a.wsol,
  destination: a.usdc,
  sourceMint: SOL_MINT,
  destinationMint: USDC_MINT,
  ...overrides,
});

/** A Metis route that wraps SOL, swaps it for USDC and closes the wrapped SOL account. */
function metisSwap(a: Accounts, route: Instruction): Instruction[] {
  return [
    limit(300_000),
    price(1_000n),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: a.wsol,
      owner: WALLET,
      mint: SOL_MINT,
    }),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: a.usdc,
      owner: WALLET,
      mint: USDC_MINT,
    }),
    getTransferSolInstruction({ source: signer, destination: a.wsol, amount: 500_000_000n }),
    getSyncNativeInstruction({ account: a.wsol }),
    route,
    getCloseAccountInstruction({ account: a.wsol, destination: WALLET, owner: signer }),
  ];
}

/** What the route does on chain: 0.5 SOL out, the USDC account opened with 41.2 USDC. */
function metisOutcome(a: Accounts, received = 41_200_000n): AccountChange[] {
  const priority = 300n;
  return [
    {
      address: WALLET,
      before: walletAccount(ONE_SOL),
      after: walletAccount(ONE_SOL - 500_000_000n - RENT - FEE - priority),
    },
    {
      address: a.usdc,
      before: null,
      after: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: received }),
    },
  ];
}

async function reasonFor(wire: string, approval: SwapApproval, changes: readonly AccountChange[]) {
  const result = await checkTransaction(wire, approval, {
    loadLookupTables: NO_TABLES,
    rpc: scriptedRpc(changes),
  });
  return result.ok ? 'passes' : result.reason;
}

async function routeReason(route: (a: Accounts) => Instruction, approval: SwapApproval = APPROVAL) {
  const a = await accounts();
  return reasonFor(wireOf(WALLET, metisSwap(a, route(a))), approval, metisOutcome(a));
}

describe('checkTransaction: Jupiter routes are bound to the approval', () => {
  it('passes a route_v2 whose on-chain floor is above the approved minimum', async () => {
    expect(await routeReason((a) => routeV2(parties(a), HONEST_ARGS))).toBe('passes');
  });

  it('passes a shared_accounts_route_v2 with the same floor', async () => {
    expect(await routeReason((a) => sharedRouteV2(parties(a), HONEST_ARGS))).toBe('passes');
  });

  it.each([
    ['a floor of 0', { ...HONEST_ARGS, quotedOutAmount: 0n }],
    ['a slippage of 10,000 bps', { ...HONEST_ARGS, slippageBps: 10_000 }],
    [
      'a floor one unit below the approved minimum',
      { ...HONEST_ARGS, quotedOutAmount: 41_414_141n, slippageBps: 100, platformFeeBps: 0 },
    ],
  ])('refuses %s, though the simulation shows enough arriving', async (_label, args) => {
    expect(await routeReason((a) => routeV2(parties(a), args))).toBe('output_too_low');
  });

  it('passes the floor exactly at the approved minimum', async () => {
    // floor(41,414,142 × 9,900 / 10,000) = 41,000,000.
    const args = { ...HONEST_ARGS, quotedOutAmount: 41_414_142n, platformFeeBps: 0 };
    expect(await routeReason((a) => routeV2(parties(a), args))).toBe('passes');
  });

  it('refuses a routing fee above the rate the user was shown', async () => {
    expect(
      await routeReason((a) => routeV2(parties(a), { ...HONEST_ARGS, platformFeeBps: 11 })),
    ).toBe('fee_too_high');
  });

  it('refuses any positive-slippage fee', async () => {
    expect(
      await routeReason((a) => routeV2(parties(a), { ...HONEST_ARGS, positiveSlippageBps: 1 })),
    ).toBe('fee_too_high');
  });

  it('refuses a route that takes more input than approved', async () => {
    expect(
      await routeReason((a) => routeV2(parties(a), { ...HONEST_ARGS, inAmount: 500_000_001n })),
    ).toBe('input_too_high');
  });

  it.each([
    ['another destination', (a: Accounts) => ({ destination: a.wsol }), 'wrong_recipient'],
    [
      'an optional destination that is not the user’s',
      () => ({ optionalDestination: ATTACKER }),
      'wrong_recipient',
    ],
    ['another transfer authority', () => ({ authority: ATTACKER }), 'unexpected_movement'],
    ['another source', (a: Accounts) => ({ source: a.usdc }), 'unexpected_movement'],
    ['another output mint', () => ({ destinationMint: SOL_MINT }), 'wrong_token'],
  ])('refuses %s', async (_label, override, reason) => {
    expect(await routeReason((a) => routeV2(parties(a, override(a)), HONEST_ARGS))).toBe(reason);
  });

  it('refuses a shared route paying another destination', async () => {
    expect(
      await routeReason((a) => sharedRouteV2(parties(a, { destination: ATTACKER }), HONEST_ARGS)),
    ).toBe('wrong_recipient');
  });

  it('refuses two routes, and a swap with no route at all', async () => {
    const a = await accounts();
    const two = metisSwap(a, routeV2(parties(a), HONEST_ARGS));
    two.splice(6, 0, routeV2(parties(a), HONEST_ARGS));
    expect(await reasonFor(wireOf(WALLET, two), APPROVAL, metisOutcome(a))).toBe(
      'unexpected_movement',
    );
    const none = metisSwap(a, routeV2(parties(a), HONEST_ARGS)).filter(
      (_each, index) => index !== 6,
    );
    expect(await reasonFor(wireOf(WALLET, none), APPROVAL, metisOutcome(a))).toBe('output_too_low');
  });

  it('refuses one unit under the minimum arriving in the simulation, too', async () => {
    const a = await accounts();
    const wire = wireOf(WALLET, metisSwap(a, routeV2(parties(a), HONEST_ARGS)));
    expect(await reasonFor(wire, APPROVAL, metisOutcome(a, 40_999_999n))).toBe('output_too_low');
  });

  it('refuses the route with a System Assign of the wallet added', async () => {
    const a = await accounts();
    const assign: Instruction = {
      programAddress: '11111111111111111111111111111111' as Address,
      accounts: [{ address: WALLET, role: AccountRole.WRITABLE_SIGNER }],
      data: Uint8Array.from([1, 0, 0, 0, ...new Array<number>(32).fill(9)]),
    };
    const wire = wireOf(WALLET, [...metisSwap(a, routeV2(parties(a), HONEST_ARGS)), assign]);
    expect(await reasonFor(wire, APPROVAL, metisOutcome(a))).toBe('instruction_not_allowed');
  });
});

describe('checkTransaction: who may sign a route comes from the transaction', () => {
  async function routeWithPayer(feePayer: Address) {
    const a = await accounts();
    const wire = wireOf(feePayer, metisSwap(a, routeV2(parties(a), HONEST_ARGS)));
    const changes = metisOutcome(a).map((change) =>
      change.address === WALLET
        ? { ...change, after: walletAccount(ONE_SOL - 500_000_000n - RENT) }
        : change,
    );
    return reasonFor(wire, APPROVAL, changes);
  }

  it('passes a gasless route whose fee Jupiter’s documented sponsor pays', async () => {
    expect(await routeWithPayer(JUPITER_GAS_SPONSOR)).toBe('passes');
  });

  it.each([
    ['an attacker', ATTACKER],
    ['a market maker no fill names', MAKER],
  ])('refuses a route whose fee payer is %s', async (_label, payer) => {
    expect(await routeWithPayer(payer)).toBe('unexpected_fee_payer');
  });
});

describe('checkTransaction: JupiterZ fills are bound to the approval', () => {
  const usdcForSol: SwapApproval = {
    ...APPROVAL,
    input: { token: 'USDC', maxAmount: 50_000_000n },
    output: { token: 'SOL', minAmount: 400_000_000n },
  };

  async function fillReason(
    amounts: { input: bigint; output: bigint },
    overrides: object = {},
    feePayer: Address = MAKER,
  ) {
    const a = await accounts();
    const fill = fillInstruction(
      {
        taker: WALLET,
        maker: MAKER,
        takerInput: a.usdc,
        takerOutput: JUPITER_ORDER_ENGINE,
        inputMint: USDC_MINT,
        outputMint: SOL_MINT,
        ...overrides,
      },
      amounts,
    );
    const outcome: AccountChange[] = [
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL + amounts.output),
      },
      {
        address: a.usdc,
        before: tokenAccount({ mint: USDC_MINT, owner: WALLET, amount: 60_000_000n }),
        after: tokenAccount({
          mint: USDC_MINT,
          owner: WALLET,
          amount: 60_000_000n - amounts.input,
        }),
      },
    ];
    return reasonFor(wireOf(feePayer, [fill]), usdcForSol, outcome);
  }

  it('refuses a fill whose fee payer is not the maker the fill names', async () => {
    expect(await fillReason({ input: 50_000_000n, output: 410_000_000n }, {}, ATTACKER)).toBe(
      'unexpected_fee_payer',
    );
  });

  it('passes a fill of exactly the approved amounts', async () => {
    expect(await fillReason({ input: 50_000_000n, output: 410_000_000n })).toBe('passes');
  });

  it('refuses a fill paying one lamport under the minimum', async () => {
    expect(await fillReason({ input: 50_000_000n, output: 399_999_999n })).toBe('output_too_low');
  });

  it('refuses a fill taking more input than approved', async () => {
    expect(await fillReason({ input: 50_000_001n, output: 410_000_000n })).toBe('input_too_high');
  });

  it('refuses a fill paying the output to someone else', async () => {
    expect(
      await fillReason({ input: 50_000_000n, output: 410_000_000n }, { takerOutput: ATTACKER }),
    ).toBe('wrong_recipient');
  });

  it('refuses a fill with another taker', async () => {
    expect(
      await fillReason({ input: 50_000_000n, output: 410_000_000n }, { taker: ATTACKER }),
    ).toBe('unexpected_movement');
  });
});

describe('checkTransaction: a swap’s lookup tables', () => {
  const TABLE = addressOf(90);

  /** The honest swap, with any of its accounts that are in `table` named only there. */
  async function reasonWithTable(table: (a: Accounts) => Address) {
    const a = await accounts();
    const tables = { [TABLE]: [table(a)] };
    const message = compressTransactionMessageUsingAddressLookupTables(
      messageOf(WALLET, metisSwap(a, routeV2(parties(a), HONEST_ARGS))),
      tables,
    );
    const wire = getBase64EncodedWireTransaction(compileTransaction(message));
    const result = await checkTransaction(wire, APPROVAL, {
      loadLookupTables: tablesLoader(tables),
      rpc: scriptedRpc(metisOutcome(a)),
    });
    return result.ok ? 'passes' : result.reason;
  }

  it('may name anyone else’s account', async () => {
    expect(await reasonWithTable(() => USDC_MINT)).toBe('passes');
  });

  it.each([
    ['the account it pays into', (a: Accounts) => a.usdc],
    ['the account it spends from', (a: Accounts) => a.wsol],
  ])('may not name %s, which would rest on the RPC’s word', async (_label, table) => {
    expect(await reasonWithTable(table)).toBe('account_from_lookup_table');
  });
});
