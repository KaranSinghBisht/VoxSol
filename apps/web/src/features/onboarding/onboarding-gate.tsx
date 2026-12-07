'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { ReactNode } from 'react';
import { findEmbeddedSolanaWallet } from '@/features/auth/embedded-wallet';
import { useSessionReports } from '@/features/auth/session-reports';
import { FirstUseScreen } from './first-use-screen';
import { showsFirstUse } from './onboarding-check';
import { useOnboarding } from './use-onboarding';

interface OnboardingGateProps {
  /** False while nobody is signed in: the children show as they are. */
  readonly active: boolean;
  readonly children: ReactNode;
}

/**
 * The signed-in view, or the first-use screen in its place while the server
 * says first use is `required`. With no answer, `absent` or `done`, the view
 * is exactly as before.
 */
export function OnboardingGate({ active, children }: OnboardingGateProps) {
  const { user } = usePrivy();
  const { refusedUserId } = useSessionReports();
  const { answer, markDone } = useOnboarding(active ? user?.id : undefined);
  const gated =
    active &&
    showsFirstUse({
      answer,
      hasWallet: findEmbeddedSolanaWallet(user) !== null,
      sessionRefused: user !== null && refusedUserId === user.id,
    });
  return gated ? <FirstUseScreen onDone={markDone} /> : children;
}
