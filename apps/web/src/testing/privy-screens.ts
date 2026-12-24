import { useEffect, useSyncExternalStore } from 'react';

/** What a screen of ours asked Privy to tell it about signing in. */
export interface LoginEvents {
  readonly onComplete?: () => void;
  readonly onError?: (code: string) => void;
}

/** What a screen of ours asked Privy to tell it about linking another way in. */
export interface LinkEvents {
  readonly onSuccess?: (done: { readonly linkMethod: string }) => void;
  readonly onError?: (code: string, tried: { readonly linkMethod: string }) => void;
}

/** Privy's own screens in this browser, which open over ours, and who waits to hear how they went. */
export interface PrivyScreens {
  /** What each was opened for, such as "sign in", in order. */
  readonly opened: string[];
  /** Whether one is over the page now. */
  open: boolean;
  readonly login: Set<LoginEvents>;
  readonly links: Set<LinkEvents>;
}

export function noScreens(): PrivyScreens {
  return { opened: [], open: false, login: new Set(), links: new Set() };
}

/** What hears of any change Privy tells the page about. */
const hearing = new Set<() => void>();

function subscribe(hear: () => void): () => void {
  hearing.add(hear);
  return () => {
    hearing.delete(hear);
  };
}

export function tellAll(): void {
  for (const hear of [...hearing]) hear();
}

/** What Privy says now, for a screen that asks it and hears of every change. */
export function useFromPrivy<T>(now: () => T): T {
  return useSyncExternalStore(subscribe, now, now);
}

/** Keeps what a screen wants to hear for as long as it is there. */
export function useHearing<T extends object>(events: T | undefined, who: () => Set<T>): void {
  useEffect(() => {
    if (events === undefined) return;
    const listeners = who();
    listeners.add(events);
    return () => {
      listeners.delete(events);
    };
  }, [events, who]);
}
