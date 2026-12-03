import type {
  BalanceDiff,
  ContactCounterparty,
  IncomingMovement,
  NetworkFee,
  OutgoingMovement,
  SwapCounterparty,
  Ticker,
  Valuation,
} from '../src/index';

/** Public example addresses, not anyone's wallet. */
export const MUMMY_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
export const PAPA_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

export const MUMMY: ContactCounterparty = {
  kind: 'contact',
  name: 'Mummy',
  address: MUMMY_ADDRESS,
};
export const PAPA: ContactCounterparty = { kind: 'contact', name: 'Papa', address: PAPA_ADDRESS };
export const JUPITER: SwapCounterparty = { kind: 'swap', venue: 'Jupiter' };

const DECIMALS: Readonly<Record<Ticker, number>> = { SOL: 9, USDC: 6, USDT: 6 };

export const inr = (amount: number): Valuation => ({ amount, currency: 'INR' });

/** 5,000 lamports, the base fee for one signature, at about ₹0.03. */
export const FEE: NetworkFee = { lamports: 5000n, value: inr(0.03) };

export function out(
  symbol: Ticker,
  baseUnits: bigint,
  value: Valuation | null,
  counterparty: OutgoingMovement['counterparty'],
): OutgoingMovement {
  return { symbol, baseUnits, decimals: DECIMALS[symbol], direction: 'out', value, counterparty };
}

export function arriving(
  symbol: Ticker,
  baseUnits: bigint,
  value: Valuation | null,
): IncomingMovement {
  return { symbol, baseUnits, decimals: DECIMALS[symbol], direction: 'in', value };
}

/** 0.5 SOL for at least 41.236612 USDC on Jupiter. */
export const SWAP: BalanceDiff = {
  movements: [
    out('SOL', 500_000_000n, inr(3450), JUPITER),
    arriving('USDC', 41_236_612n, inr(3812.2)),
  ],
  networkFee: FEE,
};

/** 1,000.01 SOL to a contact: the audit's rounded-debit case. */
export const sendSol = (counterparty: ContactCounterparty): BalanceDiff => ({
  movements: [out('SOL', 1_000_010_000_000n, inr(15_000_000), counterparty)],
  networkFee: FEE,
});
