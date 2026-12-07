'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { fetchOnboarding } from './onboarding-api';
import type { OnboardingAnswer } from './onboarding-check';

interface Answered {
  readonly userId: string;
  readonly answer: OnboardingAnswer | null;
}

export interface Onboarding {
  /** What /api/me said for this user; null until it answers, or when it couldn't. */
  readonly answer: OnboardingAnswer | null;
  /** Called once the statement is stored, so the screen steps aside without asking again. */
  readonly markDone: () => void;
}

/**
 * Asks /api/me once per signed-in user whether first use still needs
 * confirming. Its own call, beside the session check's, so the session
 * code stays as it is; a refusal it gets is reported to the session panel
 * like any other. A failed call leaves the view as it was: the server
 * still refuses what needs first use, and the next load asks again.
 */
export function useOnboarding(userId: string | undefined): Onboarding {
  const { report } = useSessionReports();
  const [answered, setAnswered] = useState<Answered | null>(null);

  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();
    void fetchOnboarding(userId, controller.signal, { getToken: getAccessToken }).then(
      (outcome) => {
        if (controller.signal.aborted) return;
        report(userId, outcome);
        setAnswered({ userId, answer: outcome.kind === 'ok' ? outcome.value : null });
      },
    );
    return () => {
      controller.abort();
    };
  }, [userId, report]);

  const markDone = useCallback(() => {
    if (userId !== undefined) setAnswered({ userId, answer: 'done' });
  }, [userId]);

  const answer = answered !== null && answered.userId === userId ? answered.answer : null;
  return { answer, markDone };
}
