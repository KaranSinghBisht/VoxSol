import type { BrowserChain } from '@/features/chain/browser-chain';
import type { Holdings } from '@/features/portfolio/holdings';
import type { DeviceKeySigner } from '../device/status';
import { allowanceJournal, type Journal } from '../gate/journal';
import type { SpendDeps } from '../gate/spend-types';
import type { SpendMachine } from './machine';
import type { ButtonLook } from './offer-look';
import type { Sentence, SheetLabel } from './offer-model';
import type { OfferProps, PayOffer, TradeOffer } from './offer-props';
import type { StoredAsk } from './offer-run';

/** The offer's memory. The ref is the source of truth; React state is what is drawn. */
export interface Bag {
  live: boolean;
  busy: boolean;
  opening: boolean;
  generation: number;
  machine: SpendMachine | null;
  sentence: Sentence | null;
  signer: DeviceKeySigner | null;
  deps: SpendDeps | null;
  stored: StoredAsk | null;
  pay: PayOffer | null;
  trade: TradeOffer | null;
  requestId: string | null;
  onClaim: OfferProps['onClaim'];
  userId: string;
  chain: BrowserChain | null;
  holdings: Holdings | null;
  journal: Journal;
  follow: AbortController;
  work: AbortController | null;
}

export function createBag(): Bag {
  return {
    live: true,
    busy: false,
    opening: false,
    generation: 0,
    machine: null,
    sentence: null,
    signer: null,
    deps: null,
    stored: null,
    pay: null,
    trade: null,
    requestId: null,
    onClaim: undefined,
    userId: '',
    chain: null,
    holdings: null,
    journal: allowanceJournal(),
    follow: new AbortController(),
    work: null,
  };
}

export interface OfferSets {
  readonly machine: (next: SpendMachine | null) => void;
  readonly sentence: (next: Sentence | null) => void;
  readonly look: (next: ButtonLook) => void;
  readonly label: (next: SheetLabel | null) => void;
}

export interface Armed {
  readonly signal: AbortSignal;
  readonly generation: number;
}
