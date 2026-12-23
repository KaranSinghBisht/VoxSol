import type { ActivityRow } from '@/features/activity/activity-view';

/** Stand-ins shaped like signatures: the preview links nowhere. */
const SIGNATURE = '1'.repeat(64);
const DOCS_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

/** Made-up activity for the design preview: a send, a swap, a receive from a stranger. */
export const SAMPLE_ACTIVITY: readonly ActivityRow[] = [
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
    link: null,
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
    link: null,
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
