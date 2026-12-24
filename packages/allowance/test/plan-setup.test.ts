// planSetup on the real program: the beta configuration in three main-wallet
// transactions, smaller ones in two or one, every size measured, and the
// state the transactions leave behind.

import { generateKeyPairSigner } from '@solana/kit';
import { describe, expect, it } from 'vitest';

import { decodeSwigState, planSetup, WRAPPED_SOL_MINT } from '../src';
import { DOLLAR, makeContacts, SOL } from './harness/allowance';
import { betaInput, setUpBeta, type BetaOptions } from './harness/beta';
import { expectPlanned } from './harness/plan';
import { accountData, createSvm } from './harness/svm';
import { ata, lamportsOf, tokenBalance, USDC, USDT } from './harness/tokens';

describe('planSetup', () => {
  it('sets up the beta configuration in three main-wallet transactions', async () => {
    const beta = await setUpBeta();
    const { plan } = beta;
    expect(plan.transactions.map((t) => [t.signer.kind, t.size])).toMatchInlineSnapshot(`
      [
        [
          "main",
          939,
        ],
        [
          "main",
          741,
        ],
        [
          "main",
          1101,
        ],
      ]
    `);
    expect(plan.transactions.map((t) => t.effects.map((e) => e.kind))).toMatchInlineSnapshot(`
      [
        [
          "create_allowance",
          "set_rent_claimer",
          "open_token_account",
          "open_token_account",
          "open_token_account",
          "wrap_sol",
          "move_token",
          "move_token",
          "move_sol",
        ],
        [
          "add_role",
        ],
        [
          "add_role",
        ],
      ]
    `);
    const state = decodeSwigState(accountData(beta.svm, plan.accounts.config));
    expect(state.rentClaimer).toBe(beta.main.address);
    expect(state.roles.map((r) => [r.id, r.authority])).toEqual([
      [0, beta.main.address],
      [1, beta.device.address],
      [2, beta.device.address],
    ]);
    const wallet = plan.accounts.wallet;
    expect(tokenBalance(beta.svm, await ata(wallet, USDC))).toBe(10n * DOLLAR);
    expect(tokenBalance(beta.svm, await ata(wallet, USDT))).toBe(5n * DOLLAR);
    expect(tokenBalance(beta.svm, await ata(wallet, WRAPPED_SOL_MINT))).toBe(SOL / 20n);
    expect(lamportsOf(beta.svm, beta.device.address)).toBe(SOL / 100n);
    expect(plan.preset.trade.caps.map((c) => [c.mint, c.total])).toMatchInlineSnapshot(`
      [
        [
          "So11111111111111111111111111111111111111112",
          40000000n,
        ],
        [
          "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          4733727n,
        ],
        [
          "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
          2843601n,
        ],
      ]
    `);
    expect(plan.preset.pay?.totals).toMatchInlineSnapshot(`
      [
        {
          "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          "total": 3786982n,
        },
        {
          "mint": "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
          "total": 1895734n,
        },
      ]
    `);
  });

  it('packs smaller configurations into fewer transactions', async () => {
    const table: Record<string, number[]> = {};
    const configs: [string, BetaOptions][] = [
      ['3 tokens, 3 contacts in USDC', { payMints: ['usdc'] }],
      ['2 tokens, 2 contacts in USDC and USDT', { tradeTokens: 2, contacts: 2 }],
      ['1 token, 3 contacts in USDC and USDT', { tradeTokens: 1 }],
      ['1 token, 1 contact in USDC', { tradeTokens: 1, contacts: 1, payMints: ['usdc'] }],
      ['3 tokens, no contacts', { contacts: 0 }],
      ['1 token, no contacts', { tradeTokens: 1, contacts: 0 }],
    ];
    for (const [name, options] of configs) {
      const beta = await setUpBeta(options);
      table[name] = beta.plan.transactions.map((t) => t.size);
    }
    expect(table).toMatchInlineSnapshot(`
      {
        "1 token, 1 contact in USDC": [
          1156,
          533,
        ],
        "1 token, 3 contacts in USDC and USDT": [
          1156,
          1101,
        ],
        "1 token, no contacts": [
          1156,
        ],
        "2 tokens, 2 contacts in USDC and USDT": [
          939,
          1230,
        ],
        "3 tokens, 3 contacts in USDC": [
          939,
          1198,
        ],
        "3 tokens, no contacts": [
          939,
          741,
        ],
      }
    `);
  });

  it('wraps no SOL when none is to be set aside', async () => {
    const [main, device] = [await generateKeyPairSigner(), await generateKeyPairSigner()];
    const input = betaInput(main, device, []);
    const kinds = async (wrapLamports: bigint) => {
      const funding = { ...input.funding, wrapLamports };
      const plan = expectPlanned(await planSetup({ ...input, funding }));
      return plan.transactions.flatMap((tx) => tx.effects.map((effect) => effect.kind));
    };
    expect(await kinds(1n)).toContain('wrap_sol');
    expect(await kinds(0n)).not.toContain('wrap_sol');
  });

  it('refuses inputs that do not add up', async () => {
    const svm = createSvm();
    const main = await generateKeyPairSigner();
    const device = await generateKeyPairSigner();
    const contacts = await makeContacts(svm, 3);
    const good = betaInput(main, device, contacts);
    const cases = {
      'device is the main wallet': { ...good, device: main.address },
      'a cap for a token with no account': { ...good, mints: [USDC, USDT] },
      'a budget missing a trade token': {
        ...good,
        budget: { ...good.budget, trade: good.budget.trade.slice(1) },
      },
      'shares over 100%': {
        ...good,
        budget: {
          ...good.budget,
          trade: good.budget.trade.map((t) => ({ ...t, shareBps: 5_000 })),
        },
      },
      'a zero per-window cap': {
        ...good,
        trade: { ...good.trade, caps: good.trade.caps.map((c) => ({ ...c, perWindow: 0n })) },
      },
      'an id of 31 bytes': { ...good, id: new Uint8Array(31) },
      'a pay budget missing a token': {
        ...good,
        budget: { ...good.budget, pay: good.budget.pay.slice(1) },
      },
      'a contact twice for one token': {
        ...good,
        pay: good.pay && {
          ...good.pay,
          recipients: [...good.pay.recipients, ...good.pay.recipients.slice(0, 1)],
        },
      },
      'a fourth contact': {
        ...good,
        pay: good.pay && {
          ...good.pay,
          recipients: [
            ...good.pay.recipients,
            { owner: device.address, mint: USDC, perWindow: DOLLAR },
          ],
        },
      },
      'funding a token with no account': {
        ...good,
        mints: [WRAPPED_SOL_MINT, USDC],
        trade: { ...good.trade, caps: good.trade.caps.slice(0, 2) },
        budget: {
          ...good.budget,
          trade: good.budget.trade.slice(0, 2),
          pay: good.budget.pay.slice(0, 1),
        },
        pay: good.pay && {
          ...good.pay,
          recipients: good.pay.recipients.filter((r) => r.mint === USDC),
        },
      },
      'the same account opened twice': { ...good, mints: [...good.mints, USDC] },
      // The attack: Mom as the contact, the attacker's account as where her payments go.
      'a contact with a token account named': {
        ...good,
        pay: good.pay && {
          ...good.pay,
          recipients: good.pay.recipients.map((r) => ({ ...r, tokenAccount: device.address })),
        },
      },
      'a swap program named': {
        ...good,
        trade: { ...good.trade, swapProgram: device.address },
      },
      'a price so high the total is zero': {
        ...good,
        budget: {
          ...good.budget,
          trade: good.budget.trade.map((t) => ({ ...t, priceMinor: 10n ** 30n })),
        },
      },
    };
    for (const [name, input] of Object.entries(cases)) {
      const result = await planSetup(input);
      expect(result.ok ? 'planned' : result.refusal.code, name).toBe('invalid_input');
    }
  });
});
