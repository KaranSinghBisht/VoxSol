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
import { decodePlanned, expectPlanned, sendPlanned } from './harness/plan';
import { defaultRoute, JUPITER_EVENT_AUTHORITY, route } from './harness/route';
import { makePool, type Pool } from './harness/standin';
import { ata, fundAta, tokenBalance, USDC, USDT, WSOL } from './harness/tokens';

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

  /** /build's setup instruction: open `mint`'s account at `at`, owned by `owner`. */
  function opening(mint: Address, at: Address, owner: Address) {
    const payer = createNoopSigner(wallet);
    return asBuildInstruction(
      getCreateAssociatedTokenIdempotentInstruction({ payer, ata: at, owner, mint }),
    );
  }

  // USDC to USDT: wrapped SOL is the third token a route may pass through.
  it('drops /build’s idempotent opening of any of the allowance’s own accounts', async () => {
    const input = await tradeInput(DOLLAR);
    const without = expectPlanned(await planTrade(input));
    const setup = [
      opening(USDT, await ata(wallet, USDT), wallet),
      opening(WSOL, await ata(wallet, WSOL), wallet),
    ];
    const planned = expectPlanned(
      await planTrade({ ...input, instructions: { ...input.instructions, setup } }),
    );
    expect(planned).toEqual(without);
    expectOk(await sendPlanned(beta.svm, planned, beta.device));
  });

  it('refuses any other setup', async () => {
    const input = await tradeInput(DOLLAR);
    const stranger = (await generateKeyPairSigner()).address;
    const own = opening(USDT, await ata(wallet, USDT), wallet);
    const cases: [string, typeof own][] = [
      ['a stranger’s account', opening(USDT, await ata(stranger, USDT), stranger)],
      [
        'the allowance’s address, a stranger’s owner',
        opening(USDT, await ata(wallet, USDT), stranger),
      ],
      ['another token’s address', opening(USDT, await ata(wallet, WSOL), wallet)],
      ['a create that fails when it is open already', { ...own, data: new Uint8Array([0]) }],
      ['another program', { ...own, programAddress: TOKEN_PROGRAM_ADDRESS }],
      ['an account too many', { ...own, accounts: [...own.accounts, ...own.accounts.slice(0, 1)] }],
    ];
    for (const [label, ix] of cases) {
      // Also behind one that is fine: each is looked at.
      for (const setup of [[ix], [own, ix]]) {
        const planned = await planTrade({
          ...input,
          instructions: { ...input.instructions, setup },
        });
        expect(planned, label).toEqual({ ok: false, refusal: { code: 'setup_not_supported' } });
      }
    }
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

  it('lets the swap write only where the route says it writes, and signs with the AI’s key alone', async () => {
    const input = await tradeInput(DOLLAR);
    const extra = (await generateKeyPairSigner()).address;
    const { swap } = input.instructions;
    const readOnly = { address: extra, isSigner: false, isWritable: false };
    const roles = async (added: typeof readOnly) => {
      const accounts = [...swap.accounts, added];
      const instructions = { ...input.instructions, swap: { ...swap, accounts } };
      const planned = expectPlanned(await planTrade({ ...input, instructions }));
      return decodePlanned(beta.svm, planned, input.addressLookupTables);
    };
    // Not the allowance's own wallet: Swig's instruction around the swap names it as written to.
    const others = swap.accounts.filter((account) => account.address !== wallet);
    const wanted = new Map(others.map((account) => [account.address, account.isWritable]));
    expect(new Set(wanted.values()).size, 'the route has accounts of both kinds').toBe(2);
    for (const isWritable of [false, true]) {
      const decoded = await roles({ ...readOnly, isWritable });
      expect(decoded.signers.map((signer) => signer.address)).toEqual([beta.device.address]);
      expect(decoded.accounts.find((account) => account.address === extra)).toMatchObject({
        signer: false,
        writable: isWritable,
      });
      for (const [at, writable] of wanted) {
        const account = decoded.accounts.find((each) => each.address === at);
        expect(account, at).toMatchObject({ signer: false, writable });
      }
    }
  });

  it('refuses the root’s role, which has no limits, and a lookup table that is not at an address', async () => {
    const invalid = { ok: false, refusal: { code: 'invalid_input' } };
    expect(await planTrade(await tradeInput(DOLLAR, { roleId: 0 }))).toEqual(invalid);
    expect((await planTrade(await tradeInput(DOLLAR, { roleId: 2 }))).ok).toBe(true);
    const addressLookupTables = { 'not an address': [USDC] };
    expect(await planTrade(await tradeInput(DOLLAR, { addressLookupTables }))).toEqual(invalid);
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
