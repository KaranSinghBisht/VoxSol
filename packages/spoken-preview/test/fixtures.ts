import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type {
  BalanceDiff,
  ContactCounterparty,
  IncomingMovement,
  NetworkFee,
  OutgoingMovement,
  SwapCounterparty,
  Valuation,
} from '../src/index';

/** Public example addresses, not anyone's wallet. */
export const MUMMY_ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
export const PAPA_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

/** A real address with no digit in it, generated that way: about 1 in 1,700 addresses are. */
export const LETTERS_ONLY_ADDRESS = 'BXGQhCvADukRpFEpiiHrokgdBxpboywetaRmjriAgFAX';

/** A real mainnet mint (BONK) that is not in the token registry. */
export const UNKNOWN_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

export const MUMMY: ContactCounterparty = {
  kind: 'contact',
  name: 'Mummy',
  address: MUMMY_ADDRESS,
};
export const PAPA: ContactCounterparty = { kind: 'contact', name: 'Papa', address: PAPA_ADDRESS };
export const JUPITER: SwapCounterparty = { kind: 'swap', venue: 'Jupiter' };

/** The registry's mint for a symbol: the only way a test names a token. */
export const mintOf = (symbol: TokenSymbol): string => TOKENS[symbol].mint;

export const inr = (amount: number): Valuation => ({ amount, currency: 'INR' });

/** 5,000 lamports, the base fee for one signature, at about ₹0.03. */
export const FEE: NetworkFee = { lamports: 5000n, value: inr(0.03) };

export function out(
  symbol: TokenSymbol,
  baseUnits: bigint,
  value: Valuation | null,
  counterparty: OutgoingMovement['counterparty'],
): OutgoingMovement {
  return { mint: mintOf(symbol), baseUnits, direction: 'out', value, counterparty };
}

export function arriving(
  symbol: TokenSymbol,
  baseUnits: bigint,
  value: Valuation | null,
): IncomingMovement {
  return { mint: mintOf(symbol), baseUnits, direction: 'in', value };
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
