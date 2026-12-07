// Can a Jupiter-sized swap be wrapped in Swig's SignV2 and still fit in one
// v0 transaction? The route is the stand-in at Jupiter's address, padded to a
// two-hop route's account count and data length with accounts that hold data
// of the sizes real AMMs use (pool states, tick arrays, vaults, oracles,
// mints), spread over three lookup tables as Jupiter returns them. What
// stays outside any table is what is specific to the user: the signer, the
// wallet, its token accounts, the Swig config. Every transaction carries the
// two compute-budget instructions. Compute figures are Swig's cost around a
// stand-in, not a real route's total.

import {
  AccountRole,
  address,
  lamports,
  type Address,
  type AddressesByLookupTableAddress,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import { beforeEach, describe, expect, it } from 'vitest';

import { getSignInstruction, JUPITER_PROGRAM_ADDRESS } from '../src';
import {
  addRole,
  defaultTradeActions,
  DOLLAR,
  expectOk,
  expectTooLarge,
  makeAllowance,
  type Allowance,
} from './harness/allowance';
import { routeAddresses, setLookupTable } from './harness/lookup';
import { makePool, standinSwap, SWAP_DATA_LENGTH, type Pool } from './harness/standin';
import { send, TRANSACTION_SIZE_LIMIT, type Outcome } from './harness/svm';
import { fundAta, setTokenAccount, USDC, USDT } from './harness/tokens';

const AMM_PROGRAM = address('whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc');
/** The seven accounts the stand-in itself uses; the rest pad it to route size. */
const STANDIN_ACCOUNTS = 7;
/** A two-hop Jupiter route's instruction data is about 40 to 60 bytes. */
const ROUTE_DATA = 48;

/**
 * Data sizes for a two-hop route's other accounts (Orca Whirlpool and
 * Raydium CLMM layouts), in the order they pad the route. Writable ones are
 * what a swap changes: pools, tick arrays, vaults, oracles.
 */
const PADDING: readonly {
  readonly bytes: number;
  readonly writable: boolean;
  readonly token?: true;
}[] = [
  { bytes: 653, writable: true }, // whirlpool state
  { bytes: 9_988, writable: true }, // tick arrays
  { bytes: 9_988, writable: true },
  { bytes: 9_988, writable: true },
  { bytes: 165, writable: true, token: true }, // vaults
  { bytes: 165, writable: true, token: true },
  { bytes: 254, writable: true }, // oracle
  { bytes: 1_544, writable: true }, // CLMM pool state
  { bytes: 10_240, writable: true }, // tick arrays
  { bytes: 10_240, writable: true },
  { bytes: 10_240, writable: true },
  { bytes: 4_075, writable: true }, // observation state
  { bytes: 1_832, writable: true }, // tick array bitmap extension
  { bytes: 82, writable: false }, // mints
  { bytes: 82, writable: false },
  { bytes: 82, writable: false },
  { bytes: 108, writable: false }, // AMM configs
  { bytes: 117, writable: false },
  { bytes: 36, writable: false }, // program accounts
  { bytes: 36, writable: false },
  { bytes: 36, writable: false },
  { bytes: 0, writable: false }, // event authorities
  { bytes: 0, writable: false },
  { bytes: 165, writable: false, token: true }, // fee accounts
  { bytes: 165, writable: false, token: true },
  { bytes: 165, writable: false, token: true },
];

let a: Allowance;
let pool: Pool;

beforeEach(async () => {
  a = await makeAllowance();
  pool = await makePool(a.svm);
  expectOk(await addRole(a, a.device.address, defaultTradeActions()));
});

function fillPadding(count: number, salt: number) {
  return routeAddresses(count, salt).map((at, i) => {
    const spec = PADDING[i % PADDING.length] ?? { bytes: 0, writable: false };
    if (spec.token) {
      setTokenAccount(a.svm, at, USDC, pool.authority, 1n);
    } else {
      a.svm.setAccount({
        address: at,
        programAddress: AMM_PROGRAM,
        data: new Uint8Array(spec.bytes).fill(7),
        executable: false,
        lamports: lamports(a.svm.minimumBalanceForRentExemption(BigInt(spec.bytes))),
        space: BigInt(spec.bytes),
      });
    }
    return { address: at, role: spec.writable ? AccountRole.WRITABLE : AccountRole.READONLY };
  });
}

interface Route {
  readonly user: Address;
  readonly from: Address;
  readonly to: Address;
  readonly accounts: number;
  readonly amount?: bigint;
}

function route(r: Route): Instruction {
  return standinSwap({
    pool,
    user: r.user,
    inMint: USDC,
    outMint: USDT,
    from: r.from,
    to: r.to,
    amountIn: r.amount ?? DOLLAR,
    amountOut: r.amount ?? DOLLAR,
    extra: fillPadding(r.accounts - STANDIN_ACCOUNTS, r.accounts),
    padding: ROUTE_DATA - SWAP_DATA_LENGTH,
  });
}

const TABLES = [
  address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'),
  address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'),
  address('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'),
];

/** Everything a Jupiter table would hold, split over three tables. */
function tables(swap: Instruction, userSide: readonly Address[]): AddressesByLookupTableAddress {
  const shared = [
    ...new Set([
      ...(swap.accounts ?? []).map((meta) => meta.address).filter((at) => !userSide.includes(at)),
      JUPITER_PROGRAM_ADDRESS,
    ]),
  ];
  const third = Math.ceil(shared.length / TABLES.length);
  return TABLES.reduce<AddressesByLookupTableAddress>((all, at, i) => {
    return { ...all, ...setLookupTable(a.svm, at, shared.slice(i * third, (i + 1) * third)) };
  }, {});
}

async function wrapped(accounts: number, withTables = true, amount = DOLLAR): Promise<Outcome> {
  const swap = route({
    user: a.swig.wallet,
    from: a.wallet.usdc,
    to: a.wallet.usdt,
    accounts,
    amount,
  });
  const lookupTables = withTables
    ? tables(swap, [a.swig.wallet, a.wallet.usdc, a.wallet.usdt])
    : {};
  const sign = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId: 1,
    authority: a.device,
    inner: [swap],
  });
  return send(a.svm, a.device, [sign], { lookupTables });
}

async function bare(main: KeyPairSigner, accounts: number): Promise<Outcome> {
  const from = await fundAta(a.svm, main.address, USDC, 10n * DOLLAR);
  const to = await fundAta(a.svm, main.address, USDT, 0n);
  const swap = route({ user: main.address, from, to, accounts });
  return send(a.svm, main, [swap], { lookupTables: tables(swap, [main.address, from, to]) });
}

describe('a Jupiter-sized swap inside SignV2', () => {
  it('fits at maxAccounts=33 with three lookup tables, and runs', async () => {
    const plain = await bare(a.main, 33);
    const inSwig = await wrapped(33);
    expectOk(plain);
    expectOk(inSwig);
    expect(inSwig.size).toBeLessThan(TRANSACTION_SIZE_LIMIT);
    expect({
      bare: [plain.size, plain.accounts],
      wrapped: [inSwig.size, inSwig.accounts],
      overheadBytes: inSwig.size - plain.size,
    }).toMatchInlineSnapshot(`
      {
        "bare": [
          500,
          35,
        ],
        "overheadBytes": 115,
        "wrapped": [
          615,
          38,
        ],
      }
    `);
    // Stand-in figures: what SignV2 adds around a 33-account route whose
    // writable accounts hold real-sized data. A real route's own compute
    // (often 100,000 to 400,000 units) comes on top.
    const swigCost = inSwig.computeUnits - plain.computeUnits;
    expect(swigCost).toBeGreaterThan(5_000n);
    expect(swigCost).toBeLessThan(60_000n);
  });

  it('does not fit without lookup tables', async () => {
    const outcome = await wrapped(33, false);
    expectTooLarge(outcome);
    expect(outcome.size).toMatchInlineSnapshot(`1474`);
  });

  it('has room for a route of up to this many accounts', async () => {
    // Amount 0: the same instruction shape without spending, so the caps do
    // not stop the search before the transaction limits do.
    let largest = 0;
    let stoppedBy = '';
    for (let accounts = 20; accounts <= 80 && stoppedBy === ''; accounts += 1) {
      const outcome = await wrapped(accounts, true, 0n).catch((error: unknown) => {
        // Kit refuses to compile a transaction over 64 unique accounts.
        stoppedBy = error instanceof Error ? error.message : String(error);
        return null;
      });
      if (outcome?.ok === true) {
        largest = accounts;
      } else if (outcome !== null) {
        stoppedBy = `${outcome.builtin ?? String(outcome.custom)} at ${String(outcome.size)} bytes`;
      }
    }
    expect(largest).toBeGreaterThanOrEqual(33);
    expect({ largest, stoppedBy }).toMatchInlineSnapshot(`
      {
        "largest": 59,
        "stoppedBy": "Transaction has 65 unique account addresses but the maximum allowed is 64",
      }
    `);
  });
});
