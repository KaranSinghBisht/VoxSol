import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { AmountUnit } from '@/features/send/form-choice';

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

export interface OfferProps {
  readonly userId: string;
  readonly wallet: string;
  readonly requestId: string | null;
  readonly pay: PayOffer | null;
  readonly trade: TradeOffer | null;
}
