import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { AmountUnit } from '@/features/send/form-choice';
import type { ClaimHold } from '../claim-hold';

export interface PayOffer {
  readonly contact: string;
  readonly name: string;
  readonly token: TokenSymbol;
  readonly value: string;
  readonly unit: AmountUnit;
}

export interface TradeOffer {
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly value: string;
  readonly unit: AmountUnit;
}

/**
 * What the offer is showing, for the screen around it to place its own
 * main-wallet button:
 * - looking: the first check has not answered yet;
 * - none: the allowance cannot do this one, so the main wallet leads;
 * - offer: the allowance can, and its button leads;
 * - sheet: the allowance's checked sheet is open;
 * - settled: a payment or swap from it went through or may have, so the
 *   same thing is not offered again from the main wallet.
 */
export type OfferStatus = 'looking' | 'none' | 'offer' | 'sheet' | 'settled';

export interface OfferProps {
  readonly userId: string;
  readonly wallet: string;
  readonly requestId: string | null;
  readonly pay: PayOffer | null;
  readonly trade: TradeOffer | null;
  /**
   * Ask on Home opens the checked sheet by itself once the allowance says
   * it can, so asking takes one tap (Approve). Send and Swap do not.
   */
  readonly opensItself?: boolean;
  readonly onStatus?: (status: OfferStatus) => void;
  /**
   * What the server said when a payment from here claimed its ask, so that
   * neither the form nor Home goes on offering a request that has been paid.
   */
  readonly onClaim?: (requestId: string, hold: ClaimHold) => void;
}
