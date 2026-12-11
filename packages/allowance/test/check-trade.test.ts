// The check before the device signs a swap: a Jupiter route_v2 wrapped by
// planTrade passes, with its pools read through a lookup table; then every
// single-field change is refused with its own reason. Swig cannot bind where
// a swap's output goes; this check must. The route is laid out as Jupiter's
// IDL lays it out but never runs: LiteSVM has no Jupiter (README).

import { address, generateKeyPairSigner, type Address, type Instruction } from '@solana/kit';
import { getTransferCheckedInstruction } from '@solana-program/token';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  checkAllowanceTransaction,
  computeBudgetInstructions,
  getSignInstruction,
  JUPITER_PROGRAM_ADDRESS,
  planTrade,
  TOKEN_PROGRAM_ADDRESS,
  type AllowanceRefusal,
  type ExpectedAllowanceTransaction,
} from '../src';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { asBuildInstruction } from './harness/build';
import { setLookupTable } from './harness/lookup';
import { decodeInstructions, decodePlanned, expectPlanned, type Tables } from './harness/plan';
import {
  defaultRoute,
  JUPITER_EVENT_AUTHORITY,
  route,
  ROUTE_V1,
  ROUTE_V2,
  routePools,
  SHARED_ROUTE_V2,
  TOKEN_2022,
  type RouteFields,
} from './harness/route';
import { PRIORITY_FEE } from './harness/svm';
import { ata, USDC, USDT, WSOL } from './harness/tokens';

const TABLE = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');

let beta: Beta;
let stranger: Address;
let tables: Tables;
let base: RouteFields;

beforeAll(async () => {
  beta = await setUpBeta();
  stranger = (await generateKeyPairSigner()).address;
  const wallet = beta.plan.accounts.wallet;
  base = defaultRoute({
    wallet,
    source: await ata(wallet, USDC),
    destination: await ata(wallet, USDT),
    sourceMint: USDC,
    destinationMint: USDT,
  });
  const shared = [...routePools(), JUPITER_EVENT_AUTHORITY, JUPITER_PROGRAM_ADDRESS];
  tables = setLookupTable(beta.svm, TABLE, [...shared, TOKEN_PROGRAM_ADDRESS, USDC, USDT]);
});

/** 1,990,000 less 50 bps of slippage, rounded down. */
const MIN_OUT = 1_980_050n;

function expected(): ExpectedAllowanceTransaction {
  return {
    kind: 'trade',
    config: beta.plan.accounts.config,
    device: beta.device.address,
    roleId: 1,
    maxPriorityFeeLamports: PRIORITY_FEE,
    inputMint: USDC,
    outputMint: USDT,
    maxInAmount: base.inAmount,
    minOutAmount: MIN_OUT,
  };
}

interface Fields {
  feePayer: Address;
  budget: Instruction[];
  roleId: number;
  route: RouteFields;
  /** Replaces the route inside SignV2 when set. */
  inner: Instruction[] | null;
}

function fields(): Fields {
  return {
    feePayer: beta.device.address,
    budget: computeBudgetInstructions(COMPUTE),
    roleId: 1,
    route: { ...base, pools: [...base.pools] },
    inner: null,
  };
}

async function check(f: Fields) {
  const sign = getSignInstruction({
    swig: beta.plan.accounts.config,
    wallet: beta.plan.accounts.wallet,
    roleId: f.roleId,
    authority: beta.device.address,
    inner: f.inner ?? [route(f.route)],
  });
  const decoded = await decodeInstructions(beta.svm, f.feePayer, [...f.budget, sign], tables);
  return checkAllowanceTransaction(decoded, expected());
}

async function usdcTransfer(): Promise<Instruction> {
  return getTransferCheckedInstruction({
    source: await ata(beta.plan.accounts.wallet, USDC),
    mint: USDC,
    destination: stranger,
    authority: beta.plan.accounts.wallet,
    amount: 1n,
    decimals: 6,
  });
}

type Mutation = [string, (f: Fields) => Promise<void> | void, AllowanceRefusal];

const set =
  <K extends keyof RouteFields>(key: K, value: () => RouteFields[K]) =>
  (f: Fields) =>
    void (f.route[key] = value());

const MUTATIONS: Mutation[] = [
  ['the main wallet pays the fee', (f) => void (f.feePayer = beta.main.address), 'fee_payer'],
  [
    'a priority fee over the most',
    (f) =>
      void (f.budget = computeBudgetInstructions({
        ...COMPUTE,
        unitPrice: COMPUTE.unitPrice + 1n,
      })),
    'fee_too_high',
  ],
  ['the pay role', (f) => void (f.roleId = 2), 'wrong_role'],
  [
    'a transfer beside the route',
    async (f) => void (f.inner = [route(f.route), await usdcTransfer()]),
    'inner_count',
  ],
  [
    'a transfer instead of the route',
    async (f) => void (f.inner = [await usdcTransfer()]),
    'inner_program',
  ],
  [
    'the route takes the device key as a pool',
    (f) => void (f.route.pools[0] = beta.device.address),
    'inner_names_device',
  ],
  [
    'the route names the Swig account',
    (f) => void (f.route.pools[1] = beta.plan.accounts.config),
    'inner_names_device',
  ],
  ['Jupiter’s v1 route', set('discriminator', () => ROUTE_V1), 'not_a_route'],
  [
    'the route spends for someone else',
    (f) => void Object.assign(f.route, { authority: stranger, authoritySigns: false }),
    'wrong_route_authority',
  ],
  ['USDT as the input token', set('sourceMint', () => USDT), 'wrong_token'],
  ['wrapped SOL as the output token', set('destinationMint', () => WSOL), 'wrong_output_token'],
  ['from the allowance’s USDT account', set('source', () => base.destination), 'wrong_source'],
  ['the output to a stranger', set('destination', () => stranger), 'wrong_recipient'],
  ['the output to the main wallet', set('destination', () => beta.main.address), 'wrong_recipient'],
  [
    'a second destination for a stranger',
    set('optionalDestination', () => stranger),
    'wrong_recipient',
  ],
  ['Token-2022 for the output', set('destinationTokenProgram', () => TOKEN_2022), 'route_accounts'],
  ['Token-2022 for the input', set('sourceTokenProgram', () => TOKEN_2022), 'route_accounts'],
  ['another program account', set('programAccount', () => stranger), 'route_accounts'],
  [
    'a route cut short before its arguments end',
    (f) => void (f.inner = [{ ...route(f.route), data: route(f.route).data?.subarray(0, 33) }]),
    'not_a_route',
  ],
  [
    'a route with too few accounts',
    (f) => void (f.inner = [{ ...route(f.route), accounts: route(f.route).accounts?.slice(0, 9) }]),
    'not_a_route',
  ],
  ['one base unit more in', set('inAmount', () => base.inAmount + 1n), 'input_too_high'],
  ['a platform fee', set('platformFeeBps', () => 1), 'route_fee'],
  ['a positive-slippage fee', set('positiveSlippageBps', () => 1), 'route_fee'],
  ['one more bps of slippage', set('slippageBps', () => base.slippageBps + 1), 'output_too_low'],
  [
    'a quote one unit lower',
    set('quotedOutAmount', () => base.quotedOutAmount - 1n),
    'output_too_low',
  ],
  ['slippage over 100%', set('slippageBps', () => 10_001), 'output_too_low'],
];

async function planned(fields: RouteFields) {
  const swap = asBuildInstruction(route(fields));
  return expectPlanned(
    await planTrade({
      config: beta.plan.accounts.config,
      device: beta.device.address,
      roleId: 1,
      quote: {
        inputMint: USDC,
        outputMint: USDT,
        inAmount: fields.inAmount,
        minOutAmount: MIN_OUT,
      },
      instructions: { setup: [], swap, cleanup: null, other: [] },
      addressLookupTables: tables,
      computeBudget: COMPUTE,
    }),
  );
}

describe('checkAllowanceTransaction for a swap', () => {
  it('passes the planned route_v2 and shared_accounts_route_v2, read through a lookup table', async () => {
    for (const shared of [false, true]) {
      const discriminator = shared ? SHARED_ROUTE_V2 : ROUTE_V2;
      const plan = await planned({ ...base, shared, discriminator });
      const decoded = await decodePlanned(beta.svm, plan, tables);
      expect(decoded.lookupTables).toEqual([TABLE]);
      const result = await checkAllowanceTransaction(decoded, expected());
      expect(result.ok ? result.value.kind : result.reason, `shared: ${String(shared)}`).toBe(
        'trade',
      );
    }
    const raw = await check(fields());
    expect(raw.ok ? raw.value.roleId : raw.reason).toBe(1);
  });

  it.each(MUTATIONS)('refuses %s', async (_name, mutate, reason) => {
    const f = fields();
    await mutate(f);
    expect(await check(f)).toEqual({ ok: false, reason });
  });

  it.each([
    ['the account it is paid into', () => base.destination],
    ['the account it spends from', () => base.source],
    ['its wallet address', () => beta.plan.accounts.wallet],
    ['its Swig account', () => beta.plan.accounts.config],
  ])('refuses a lookup table naming %s', async (_name, own) => {
    const f = fields();
    const sign = getSignInstruction({
      swig: beta.plan.accounts.config,
      wallet: beta.plan.accounts.wallet,
      roleId: f.roleId,
      authority: beta.device.address,
      inner: [route(f.route)],
    });
    const named = { [TABLE]: [...(tables[TABLE] ?? []), own()] };
    const decoded = await decodeInstructions(beta.svm, f.feePayer, [...f.budget, sign], named);
    expect(await checkAllowanceTransaction(decoded, expected())).toEqual({
      ok: false,
      reason: 'account_from_lookup_table',
    });
  });

  it('refuses an approval with no minimum, no maximum, or one token on both sides', async () => {
    const f = fields();
    const sign = getSignInstruction({
      swig: beta.plan.accounts.config,
      wallet: beta.plan.accounts.wallet,
      roleId: 1,
      authority: beta.device.address,
      inner: [route(f.route)],
    });
    const decoded = await decodeInstructions(beta.svm, f.feePayer, [...f.budget, sign], tables);
    const t = expected();
    const bad: ExpectedAllowanceTransaction[] = [
      { ...t, minOutAmount: 0n } as ExpectedAllowanceTransaction,
      { ...t, maxInAmount: 0n } as ExpectedAllowanceTransaction,
      { ...t, outputMint: USDC } as ExpectedAllowanceTransaction,
    ];
    for (const approval of bad) {
      expect(await checkAllowanceTransaction(decoded, approval)).toEqual({
        ok: false,
        reason: 'invalid_approval',
      });
    }
  });

  it('reads accounts from the browser’s own table, not the server’s', async () => {
    const plan = await planned(base);
    // The server said the token program; the browser's read of the table says otherwise.
    const own = (tables[TABLE] ?? []).map((at) => (at === TOKEN_PROGRAM_ADDRESS ? stranger : at));
    const decoded = await decodePlanned(beta.svm, plan, { [TABLE]: own });
    expect(await checkAllowanceTransaction(decoded, expected())).toEqual({
      ok: false,
      reason: 'route_accounts',
    });
  });
});
