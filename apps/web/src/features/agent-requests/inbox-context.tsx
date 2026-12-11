'use client';

import { createContext } from 'react';
import type { InboxState } from './inbox-rows';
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
  readonly apply: (event: SessionEvent) => SessionStep;
  readonly turnPause: (action: 'pause' | 'resume') => void;
}

export const InboxContext = createContext<InboxContextValue | null>(null);
