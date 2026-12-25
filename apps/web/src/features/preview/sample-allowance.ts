import type { Address } from '@solana/kit';
import type { TokenView } from '@voxsol/allowance';
import type { BookEntry } from '@/features/contacts/verify-book';
import { ALLOWANCE_TOKENS } from '@/features/allowance/constants';
import type { ExitBlock } from '@/features/allowance/exit/exit-view';
import type { SheetModel } from '@/features/allowance/exit/sheet-lines';
import type { SpendLeftLine } from '@/features/allowance/spend/left-lines';
import type { PermitSummary } from '@/features/allowance/gate/summary';
import type { AmountField } from '@/features/allowance/setup/amounts';
import type { PayLine, Review } from '@/features/allowance/setup/review';

/** Made-up numbers for the AI allowance's screens. The two addresses are well-known public ones. */
const ROHIT = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const MUMMY = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const ACCOUNT = ROHIT as Address;

type Symbol = AmountField['symbol'];

function mintOf(symbol: Symbol): Address {
  const token = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (token === undefined) throw new Error(symbol);
  return token.mint;
}

export const SAMPLE_PEOPLE: readonly BookEntry[] = [
  { name: 'Mummy', address: MUMMY as Address, setAside: null },
  { name: 'Rohit', address: ROHIT as Address, setAside: null },
];

export const SAMPLE_FIELDS: readonly AmountField[] = [
  { symbol: 'SOL', most: '0.12', mostBase: 120_000_000n, priceMinor: 1_580_000n, decimals: 9 },
  { symbol: 'USDC', most: '22', mostBase: 22_000_000n, priceMinor: 9_001n, decimals: 6 },
  { symbol: 'USDT', most: '15', mostBase: 15_000_000n, priceMinor: 9_000n, decimals: 6 },
];

/** What the check says for the people chosen. */
export function sampleReview(selected: readonly string[]): Review {
  const pays: PayLine[] = SAMPLE_PEOPLE.filter((person) => selected.includes(person.address)).map(
    ({ name, address }) => ({ name, address, symbol: 'USDC', amount: '1.5' }),
  );
  return {
    lines: [
      { symbol: 'SOL', goesIn: '0.05', day: '0.02', all: '0.05' },
      { symbol: 'USDC', goesIn: '10', day: '4', all: '10' },
      { symbol: 'USDT', goesIn: '0', day: '0', all: '0' },
    ],
    pays,
    nobody: pays.length === 0,
    fee: '0.00006',
    floatSol: '0.01',
    approvals: 2,
  };
}

/** One approval's simulation: what leaves, what is set aside, what the AI keeps for fees. */
export function samplePermit(step: number): PermitSummary {
  const leaves: readonly (readonly [Symbol, bigint])[] =
    step === 0
      ? [['SOL', 12_400_000n]]
      : [
          ['SOL', 50_000_000n],
          ['USDC', 10_000_000n],
        ];
  return {
    operation: 'setup',
    config: ACCOUNT,
    signer: ACCOUNT,
    observed: {
      movements: leaves.map(([symbol, amount]) => ({
        mint: mintOf(symbol),
        leaves: amount,
        arrives: 0n,
      })),
      fee: { payer: ACCOUNT, paidByUser: true, base: 5_000n, priority: 15_000n },
      deposits: {
        intoOwnAccounts: step === 0 ? 2_400_000n : 2_039_280n,
        refundedFromOwnAccounts: 0n,
        openedForOthers: [],
        openedOwnAccounts: [],
      },
      authorityChanges: [],
      closedAccounts: [],
      wallet: { lamportsBefore: 520_000_000n, lamportsAfter: 505_000_000n },
      accounts: [],
    },
    feeLamports: 20_000n,
    leftBehind: [],
    stuck: [],
    staleAtMs: 0,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: ACCOUNT,
    continues: false,
  };
}

function left(
  roleId: number,
  use: SpendLeftLine['use'],
  symbol: Symbol,
  leftNow: bigint,
  total: bigint,
): SpendLeftLine {
  const window: TokenView['window'] = {
    rule: 'fixed',
    windowSlots: 396_000n,
    limit: total,
    spent: total - leftNow,
    available: leftNow,
    windowStart: 0n,
    refillsAt: null,
  };
  const today: TokenView = { mint: mintOf(symbol), window, total, leftNow, risesAt: null };
  return { roleId, use, symbol, today, total, decimals: symbol === 'SOL' ? 9 : 6 };
}

/** An allowance in use: two tokens in it, and what is left of each limit. */
export const SAMPLE_BLOCK: ExitBlock = {
  kind: 'active',
  n: 0,
  config: ACCOUNT,
  heading: 'aiOn',
  holdings: [
    { symbol: 'SOL', wrapped: true, baseUnits: 50_000_000n },
    { symbol: 'USDC', wrapped: false, baseUnits: 8_500_000n },
  ],
  balancesUnknown: false,
  left: [
    left(1, 'trade', 'SOL', 20_000_000n, 50_000_000n),
    left(1, 'trade', 'USDC', 2_500_000n, 8_500_000n),
    left(2, 'pay', 'USDC', 1_500_000n, 3_000_000n),
  ],
  slot: 0n,
  capabilities: [],
  primary: 'both',
  secondary: 'stop',
};

/** The sheet for stopping the AI and bringing the money home. */
export const SAMPLE_EXIT: SheetModel = {
  operation: 'stop_and_home',
  happens: 'both',
  stopLine: 'sheetStop',
  amounts: [
    { mint: mintOf('SOL'), text: '0.05 SOL', beside: '₹790.00' },
    { mint: mintOf('USDC'), text: '8.5 USDC', beside: '₹765.09' },
  ],
  described: null,
  fee: '0.00002 SOL',
  stays: [
    { key: 'account', amount: '0.0024 SOL' },
    { key: 'minimum', amount: '0.00089 SOL' },
  ],
  rentTo: null,
  floatAmount: '0.0099 SOL',
  floatStays: true,
  choices: { unwrapSol: true, closeTokenAccounts: true },
  changed: false,
  held: false,
  refreshing: false,
  continues: false,
  feeShort: false,
  offerConfirm: true,
};
