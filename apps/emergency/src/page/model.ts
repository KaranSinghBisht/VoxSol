import type { Found } from '../flow/find';
import type { ReadyHome, ReadyStop } from '../flow/prepare';
import type { SessionAccount, StandardWallet } from '../wallet/session';

export type Lang = 'en' | 'hi';
export type Ready = ReadyStop | ReadyHome;

export type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'framed' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview'; readonly ready: Ready }
  | { readonly kind: 'signing'; readonly ready: Ready }
  | { readonly kind: 'following'; readonly ready: Ready; readonly signature: string }
  | {
      readonly kind: 'settled';
      readonly operation: Ready['operation'];
      readonly signature: string;
      readonly verdict: 'final' | 'failed' | 'expired';
    }
  | {
      readonly kind: 'refused';
      readonly code: string;
      readonly signature?: string;
      readonly node?: string;
    };

export interface PageModel {
  readonly lang: Lang;
  readonly rpcInput: string;
  readonly wallets: readonly StandardWallet[];
  readonly accounts: readonly SessionAccount[];
  readonly session: SessionAccount | null;
  readonly found: Found | null;
  /** The node origin named in a none-found or final sentence. */
  readonly node: string;
  readonly phase: Phase;
}

export function blankModel(): PageModel {
  return {
    lang: 'en',
    rpcInput: '',
    wallets: [],
    accounts: [],
    session: null,
    found: null,
    node: '',
    phase: { kind: 'idle' },
  };
}

export function busy(phase: Phase): boolean {
  return phase.kind === 'checking' || phase.kind === 'signing' || phase.kind === 'following';
}
