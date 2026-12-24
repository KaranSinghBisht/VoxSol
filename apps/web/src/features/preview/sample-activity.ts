import type { ActivityRow } from '@/features/activity/activity-view';

/** A stand-in shaped like a signature, and the explorer's own front page in place of a transaction's. */
const SIGNATURE = '1'.repeat(64);
const EXPLORER = 'https://explorer.solana.com/';
const DOCS_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** An entry read from the chain, as everything to do with the AI allowance is. */
const FROM_CHAIN = {
  source: 'chain',
  signature: SIGNATURE,
  status: 'finalized',
  failure: null,
  currency: null,
  feeLamports: null,
} as const;

/** Money put aside for the AI, and what the AI then did with it. */
const ALLOWANCE_ACTIVITY: readonly ActivityRow[] = [
  {
    entry: {
      ...FROM_CHAIN,
      kind: 'allowance_send',
      at: '2026-12-19T09:12:00.000Z',
      legs: [{ direction: 'out', token: 'USDC', amount: '1000000', valueThen: null }],
      counterparty: DOCS_ADDRESS,
    },
    counterparty: { kind: 'contact', name: 'Mummy' },
    link: EXPLORER,
  },
  {
    entry: {
      ...FROM_CHAIN,
      kind: 'allowance_swap',
      at: '2026-12-18T16:40:00.000Z',
      legs: [
        { direction: 'out', token: 'USDC', amount: '500000', valueThen: null },
        { direction: 'in', token: 'SOL', amount: '2840000', valueThen: null },
      ],
      counterparty: null,
    },
    counterparty: { kind: 'none' },
    link: EXPLORER,
  },
  {
    entry: {
      ...FROM_CHAIN,
      kind: 'between_wallets',
      at: '2026-12-18T16:31:00.000Z',
      legs: [{ direction: 'out', token: 'USDC', amount: '10000000', valueThen: null }],
      counterparty: null,
    },
    counterparty: { kind: 'none' },
    link: EXPLORER,
  },
];

/** Made-up activity for the design preview: the AI's, then a send, a swap, a receive from a stranger. */
export const SAMPLE_ACTIVITY: readonly ActivityRow[] = [
  ...ALLOWANCE_ACTIVITY,
  {
    entry: {
      source: 'ledger',
      signature: SIGNATURE,
      kind: 'send',
      status: 'finalized',
      failure: null,
      at: '2026-12-16T05:10:00.000Z',
      legs: [{ direction: 'out', token: 'USDC', amount: '1500000', valueThen: '135' }],
      currency: 'INR',
      feeLamports: '5000',
      counterparty: DOCS_ADDRESS,
    },
    counterparty: { kind: 'contact', name: 'Mummy' },
    link: EXPLORER,
  },
  {
    entry: {
      source: 'ledger',
      signature: SIGNATURE,
      kind: 'swap',
      status: 'finalized',
      failure: null,
      at: '2026-12-15T13:42:00.000Z',
      legs: [
        { direction: 'out', token: 'USDC', amount: '5000000', valueThen: '450' },
        { direction: 'in', token: 'SOL', amount: '28400000', valueThen: '449' },
      ],
      currency: 'INR',
      feeLamports: '5000',
      counterparty: null,
    },
    counterparty: { kind: 'none' },
    link: EXPLORER,
  },
  {
    entry: {
      source: 'chain',
      signature: SIGNATURE,
      kind: 'receive',
      status: 'finalized',
      failure: null,
      at: '2026-12-14T08:05:00.000Z',
      legs: [{ direction: 'in', token: 'SOL', amount: '50000000', valueThen: null }],
      currency: null,
      feeLamports: null,
      counterparty: DOCS_ADDRESS,
    },
    counterparty: { kind: 'unknown', masked: '7xKX…gAsU', lookalikeOf: null },
    link: null,
  },
];
