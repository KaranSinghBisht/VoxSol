'use client';

import { createContext } from 'react';
import type { InboxState } from './inbox-rows';
import type { Settlement } from './review-link';
import type { Session, SessionEvent, SessionStep } from './session';

export interface InboxContextValue {
  readonly userId: string | null;
  readonly inbox: InboxState;
  readonly now: number;
  readonly session: Session;
  /** The session including an edit from this same turn, before React renders it. */
  readonly latestSession: () => Session;
  readonly pauseWorking: boolean;
  readonly pauseFailed: boolean;
  readonly decline: (id: string) => void;
  /** Reads what is waiting again now, instead of at the next look. */
  readonly refresh: () => void;
  readonly apply: (event: SessionEvent) => SessionStep;
  /**
   * What became of an ask paid, or refused, from its form: the open one, or
   * the one the answer names. Home stops listing it at once when it was paid.
   */
  readonly settle: (settlement: Settlement, requestId: string | null) => void;
  readonly turnPause: (action: 'pause' | 'resume') => void;
}

export const InboxContext = createContext<InboxContextValue | null>(null);
