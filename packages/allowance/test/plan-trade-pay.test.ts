// planTrade and planPay on the real program: what lands, what Swig refuses
// (asserted with the failing program and the exact error), what the plans
// refuse before anything is signed, and the sizes, with and without lookup
// tables.

import { address, createNoopSigner, generateKeyPairSigner, type Address } from '@solana/kit';
import { getCreateAssociatedTokenIdempotentInstruction } from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import { planPay, planTrade, SwigErrorCode, TOKEN_PROGRAM_ADDRESS, type TradeInput } from '../src';
import { DOLLAR, expectOk, expectRefused, TEST_WINDOW } from './harness/allowance';
import { COMPUTE, setUpBeta, type Beta } from './harness/beta';
import { asBuildInstruction, standinBuild } from './harness/build';
import { routeAddresses, setLookupTable } from './harness/lookup';
import { expectPlanned, sendPlanned } from './harness/plan';
import { defaultRoute, JUPITER_EVENT_AUTHORITY, route } from './harness/route';
import { makePool, type Pool } from './harness/standin';
import { ata, fundAta, tokenBalance, USDC, USDT } from './harness/tokens';

let beta: Beta;
let pool: Pool;
let wallet: Address;

beforeEach(async () => {
  beta = await setUpBeta();
  beta.svm.warpToSlot(4n * TEST_WINDOW + 5n);
  pool = await makePool(beta.svm);
  wallet = beta.plan.accounts.wallet;
});

async function tradeInput(amount: bigint, change: Partial<TradeInput> = {}): Promise<TradeInput> {
  const build = standinBuild({
    svm: beta.svm,
    pool,
    wallet,
    inMint: USDC,
    outMint: USDT,
    from: await ata(wallet, USDC),
    to: await ata(wallet, USDT),
    amount,
  });
  return {
    config: beta.plan.accounts.config,
    device: beta.device.address,
    roleId: 1,
    quote: { inputMint: USDC, outputMint: USDT, inAmount: amount, minOutAmount: amount },
    ...build,
    computeBudget: COMPUTE,
    ...change,
  };
}

function payInput(contact: Address, amount: bigint) {
  return {
    config: beta.plan.accounts.config,
    device: beta.device.address,
    roleId: 2,
    mint: USDC,
    decimals: 6,
    contact,
    amount,
    computeBudget: COMPUTE,
  };
}

describe('planTrade', () => {
  it('runs a swap through the trade role, and Swig refuses one over the window cap', async () => {
    const ok = expectPlanned(await planTrade(await tradeInput(2n * DOLLAR)));
    expectOk(await sendPlanned(beta.svm, ok, beta.device));
    expect(tokenBalance(beta.svm, await ata(wallet, USDC))).toBe(8n * DOLLAR);
    const over = expectPlanned(await planTrade(await tradeInput(DOLLAR + 1n)));
    expectRefused(await sendPlanned(beta.svm, over, beta.device), { builtin: 'InsufficientFunds' });
    expect(ok.size).toMatchInlineSnapshot(`470`);
  });

  it('drops /build’s idempotent opening of the allowance’s own account, and refuses any other setup', async () => {
    const own = getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(wallet),
      ata: await ata(wallet, USDT),
      owner: wallet,
      mint: USDT,
    });
    const input = await tradeInput(DOLLAR);
    const withOwn = { ...input.instructions, setup: [asBuildInstruction(own)] };
    const planned = expectPlanned(await planTrade({ ...input, instructions: withOwn }));
    expectOk(await sendPlanned(beta.svm, planned, beta.device));
    const stranger = (await generateKeyPairSigner()).address;
    const theirs = getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(wallet),
      ata: await ata(stranger, USDT),
      owner: stranger,
      mint: USDT,
    });
    const withTheirs = { ...input.instructions, setup: [asBuildInstruction(theirs)] };
    expect(await planTrade({ ...input, instructions: withTheirs })).toEqual({
      ok: false,
      refusal: { code: 'setup_not_supported' },
    });
    const mixed = getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(wallet),
      ata: await ata(wallet, USDT),
      owner: stranger,
      mint: USDT,
    });
    const withMixed = { ...input.instructions, setup: [asBuildInstruction(mixed)] };
    expect(await planTrade({ ...input, instructions: withMixed })).toEqual({
      ok: false,
      refusal: { code: 'setup_not_supported' },
    });
  });

  it('refuses a cleanup, other instructions, another program and another signer', async () => {
    const input = await tradeInput(DOLLAR);
    const { swap } = input.instructions;
    const stranger = (await generateKeyPairSigner()).address;
    const cases: [TradeInput['instructions'], string][] = [
      [{ ...input.instructions, cleanup: swap }, 'extra_instructions'],
      [{ ...input.instructions, other: [swap] }, 'extra_instructions'],
      [
        { ...input.instructions, swap: { ...swap, programAddress: TOKEN_PROGRAM_ADDRESS } },
        'wrong_swap_program',
      ],
      [
        {
          ...input.instructions,
          swap: {
            ...swap,
            accounts: [...swap.accounts, { address: stranger, isSigner: true, isWritable: false }],
          },
        },
        'unexpected_signer',
      ],
    ];
    for (const [instructions, code] of cases) {
      expect(await planTrade({ ...input, instructions }), code).toEqual({
        ok: false,
        refusal: { code },
      });
    }
  });

  it('fits a 33-account route with a lookup table, not without, and refuses past 64 accounts', async () => {
    const sized = async (pools: number, withTable: boolean) => {
      const fields = defaultRoute({
        wallet,
        source: await ata(wallet, USDC),
        destination: await ata(wallet, USDT),
        sourceMint: USDC,
        destinationMint: USDT,
      });
      const ix = route({ ...fields, pools: routeAddresses(pools, 55) });
      const table = address('5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1');
      const shared = [
        ...routeAddresses(pools, 55),
        JUPITER_EVENT_AUTHORITY,
        TOKEN_PROGRAM_ADDRESS,
        USDC,
        USDT,
      ];
      const tables = withTable ? setLookupTable(beta.svm, table, shared) : {};
      const input = await tradeInput(DOLLAR);
      const instructions = { ...input.instructions, swap: asBuildInstruction(ix) };
      return planTrade({ ...input, instructions, addressLookupTables: tables });
    };
    const withTable = expectPlanned(await sized(23, true));
    expect(withTable.size).toMatchInlineSnapshot(`563`);
    expect(await sized(23, false)).toMatchInlineSnapshot(`
      {
        "ok": false,
        "refusal": {
          "code": "too_large",
          "size": 1366,
        },
      }
    `);
    expect(await sized(54, true)).toEqual({ ok: false, refusal: { code: 'too_many_accounts' } });
  });
});

describe('planPay', () => {
  it('pays a contact; Swig refuses over the contact’s cap and to anyone else', async () => {
    const contact = beta.contacts[1]?.owner.address ?? wallet;
    const ok = expectPlanned(await planPay(payInput(contact, 2n * DOLLAR)));
    expectOk(await sendPlanned(beta.svm, ok, beta.device));
    expect(tokenBalance(beta.svm, await ata(contact, USDC))).toBe(2n * DOLLAR);
    const over = expectPlanned(await planPay(payInput(contact, 1n)));
    expectRefused(await sendPlanned(beta.svm, over, beta.device), {
      custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded,
    });
    const stranger = await generateKeyPairSigner();
    await fundAta(beta.svm, stranger.address, USDC, 0n);
    const elsewhere = expectPlanned(await planPay(payInput(stranger.address, 1n)));
    expectRefused(await sendPlanned(beta.svm, elsewhere, beta.device), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
    expect(ok.size).toMatchInlineSnapshot(`450`);
  });

  it('stops at the role’s total across contacts', async () => {
    const total = beta.plan.preset.pay?.totals?.find((t) => t.mint === USDC)?.total ?? 0n;
    const [first, second] = beta.contacts;
    expectOk(
      await sendPlanned(
        beta.svm,
        expectPlanned(await planPay(payInput(first?.owner.address ?? wallet, 2n * DOLLAR))),
        beta.device,
      ),
    );
    const rest = total - 2n * DOLLAR;
    const tooMuch = expectPlanned(
      await planPay(payInput(second?.owner.address ?? wallet, rest + 1n)),
    );
    expectRefused(await sendPlanned(beta.svm, tooMuch, beta.device), {
      custom: SwigErrorCode.PermissionDeniedInsufficientBalance,
    });
    expectOk(
      await sendPlanned(
        beta.svm,
        expectPlanned(await planPay(payInput(second?.owner.address ?? wallet, rest))),
        beta.device,
      ),
    );
  });

  it('refuses a token account or a swap program named in the input', async () => {
    const contact = beta.contacts[0]?.owner.address ?? wallet;
    const named = { ...payInput(contact, DOLLAR), to: await ata(wallet, USDC) };
    expect(await planPay(named)).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
    const trade = { ...(await tradeInput(DOLLAR)), swapProgram: TOKEN_PROGRAM_ADDRESS };
    expect(await planTrade(trade)).toEqual({ ok: false, refusal: { code: 'invalid_input' } });
  });

  it('refuses a zero amount before building anything', async () => {
    expect(await planPay(payInput(wallet, 0n))).toEqual({
      ok: false,
      refusal: { code: 'invalid_input' },
    });
  });
});
