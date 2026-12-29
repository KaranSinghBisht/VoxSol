'use client';

import { useCallback, useEffect, useState, type ComponentType } from 'react';

/** Where a screen's code is, while it is not here. */
export interface WaitingProps {
  /** `loading` the first time, `failed` when it did not arrive, `retrying` after "Try again". */
  readonly state: 'loading' | 'failed' | 'retrying';
  readonly onRetry: () => void;
}

export interface Later<Props extends object> {
  /** The screen, or `Waiting` until its code has arrived. */
  readonly Screen: ComponentType<Props>;
  /** Fetches the code before anyone opens the screen. A failure says nothing: opening it asks again. */
  readonly ahead: () => void;
}

/**
 * A screen whose code is fetched when it is first opened, or `ahead` of that.
 * React's own lazy() shows its fallback for a moment even when the code is
 * already here, and keeps a failure until the page is loaded again. This one
 * shows a screen that has arrived at once, and can try again.
 */
export function later<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  Waiting: ComponentType<WaitingProps>,
): Later<Props> {
  let arrived: { readonly Component: ComponentType<Props> } | null = null;
  const fetchOnce = async () => (arrived ??= { Component: await load() });

  function Screen(props: Props) {
    const [here, setHere] = useState(arrived);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(-1);

    useEffect(() => {
      let current = true;
      fetchOnce().then(
        (code) => {
          if (current) setHere(code);
        },
        () => {
          if (current) setFailed(attempt);
        },
      );
      return () => {
        current = false;
      };
    }, [attempt]);

    const retry = useCallback(() => {
      setAttempt((last) => last + 1);
    }, []);

    if (here !== null) return <here.Component {...props} />;
    const pending = attempt === 0 ? 'loading' : 'retrying';
    return <Waiting state={failed === attempt ? 'failed' : pending} onRetry={retry} />;
  }

  return {
    Screen,
    ahead: () => {
      fetchOnce().catch(() => undefined);
    },
  };
}
