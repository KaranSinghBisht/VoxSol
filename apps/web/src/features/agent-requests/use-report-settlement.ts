'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { watchSettlement, WATCH_IDLE } from './plan-settlement';
import type { Settlement } from './review-link';

/**
 * Reports a plan's settlement once, and only after this tap entered planning.
 * `armed` is set in the submit handler that sent the request id, so a refusal
 * already on screen is not treated as the answer.
 */
export function useReportSettlement(
  phase: string,
  serverError: string | null,
  armed: RefObject<boolean>,
  onSettled: (settlement: Settlement) => void,
): void {
  const watch = useRef(WATCH_IDLE);
  const report = useRef(onSettled);
  useEffect(() => {
    report.current = onSettled;
  }, [onSettled]);
  useEffect(() => {
    const next = watchSettlement({ ...watch.current, armed: armed.current }, phase, serverError);
    watch.current = next.watch;
    if (next.settlement !== null) report.current(next.settlement);
  }, [armed, phase, serverError]);
}
