// The beta configuration, set up through planSetup exactly as the app will:
// a trade role for SOL (wrapped), USDC and USDT; a pay role for three
// contacts, each paid in USDC and USDT (six contact entries), with a total
// per token; every total sized from a ₹2,000 cap with 25% headroom.

import { generateKeyPairSigner, lamports, type KeyPairSigner } from '@solana/kit';
import type { LiteSVM } from 'litesvm';

import { JUPITER_PROGRAM_ADDRESS, planSetup, type SetupInput, type SetupPlan } from '../../src';
import {
  DOLLAR,
  expectOk,
  makeContacts,
  randomId,
  SOL,
  TEST_WINDOW,
  type Contact,
} from './allowance';
import { expectPlanned, sendAll } from './plan';
import { COMPUTE_UNIT_LIMIT, COMPUTE_UNIT_PRICE, createSvm } from './svm';
import { fundAta, setAllMints, USDC, USDT, WSOL } from './tokens';

export const COMPUTE = { unitLimit: COMPUTE_UNIT_LIMIT, unitPrice: COMPUTE_UNIT_PRICE } as const;

/** Prices in paise, rounded up, as the app would pass them. */
const PRICES = { sol: 1_200_000n, usdc: 8_450n, usdt: 8_440n } as const;

export interface BetaOptions {
  /** Contacts in the pay role, 0 to 3 (0: no pay role). */
  readonly contacts?: number;
  /** Tokens paid to each contact: USDC, or USDC and USDT. */
  readonly payMints?: readonly ('usdc' | 'usdt')[];
  /** Tokens the trade role covers, in this order: SOL, USDC, USDT. */
  readonly tradeTokens?: 1 | 2 | 3;
}

function trade(tokens: number): SetupInput['trade'] {
  const caps = [
    { mint: WSOL, perWindow: SOL / 50n },
    { mint: USDC, perWindow: 3n * DOLLAR },
    { mint: USDT, perWindow: 3n * DOLLAR },
  ];
  return {
    swapProgram: JUPITER_PROGRAM_ADDRESS,
    windowSlots: TEST_WINDOW,
    caps: caps.slice(0, tokens),
  };
}

function budget(tokens: number, payMints: readonly ('usdc' | 'usdt')[]): SetupInput['budget'] {
  const all = [
    { mint: WSOL, decimals: 9, priceMinor: PRICES.sol, shareBps: 3_000 },
    { mint: USDC, decimals: 6, priceMinor: PRICES.usdc, shareBps: 2_500 },
    { mint: USDT, decimals: 6, priceMinor: PRICES.usdt, shareBps: 1_500 },
  ];
  const pay = {
    usdc: { mint: USDC, decimals: 6, priceMinor: PRICES.usdc, shareBps: 2_000 },
    usdt: { mint: USDT, decimals: 6, priceMinor: PRICES.usdt, shareBps: 1_000 },
  };
  return {
    capMinor: 200_000n,
    headroomBps: 2_500,
    trade: all.slice(0, tokens),
    pay: payMints.map((m) => pay[m]),
  };
}

function pay(
  contacts: readonly Contact[],
  payMints: readonly ('usdc' | 'usdt')[],
): SetupInput['pay'] {
  if (contacts.length === 0) {
    return null;
  }
  const recipients = payMints.flatMap((m) =>
    contacts.map((c) => ({
      owner: c.owner.address,
      mint: m === 'usdc' ? USDC : USDT,
      tokenAccount: m === 'usdc' ? c.usdc : c.usdt,
      perWindow: 2n * DOLLAR,
    })),
  );
  return { windowSlots: TEST_WINDOW, recipients };
}

export function betaInput(
  main: KeyPairSigner,
  device: KeyPairSigner,
  contacts: readonly Contact[],
  options: BetaOptions = {},
): SetupInput {
  const tokens = options.tradeTokens ?? 3;
  const payMints = contacts.length === 0 ? [] : (options.payMints ?? ['usdc', 'usdt']);
  return {
    main: main.address,
    device: device.address,
    id: randomId(),
    mints: [WSOL, USDC, USDT],
    funding: {
      wrapLamports: SOL / 20n,
      tokens: [
        { mint: USDC, decimals: 6, amount: 10n * DOLLAR },
        { mint: USDT, decimals: 6, amount: 5n * DOLLAR },
      ],
      deviceFloatLamports: SOL / 100n,
    },
    trade: trade(tokens),
    pay: pay(contacts, payMints),
    budget: budget(tokens, payMints),
    computeBudget: COMPUTE,
  };
}

export interface Beta {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly device: KeyPairSigner;
  readonly contacts: readonly Contact[];
  readonly plan: SetupPlan;
}

/** A fresh chain with the main wallet funded in SOL, USDC and USDT, and the allowance set up. */
export async function setUpBeta(options: BetaOptions = {}): Promise<Beta> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const device = await generateKeyPairSigner();
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 100n * DOLLAR);
  await fundAta(svm, main.address, USDT, 100n * DOLLAR);
  const contacts = await makeContacts(svm, options.contacts ?? 3);
  const plan = expectPlanned(await planSetup(betaInput(main, device, contacts, options)));
  for (const outcome of await sendAll(svm, plan.transactions, main)) {
    expectOk(outcome);
  }
  return { svm, main, device, contacts, plan };
}
