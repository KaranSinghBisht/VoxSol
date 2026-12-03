'use client';

import { useCallback, useState } from 'react';
import { defaultCurrency, isSupportedCurrency, type CurrencyCode } from './currencies';

const STORAGE_KEY = 'voxsol.currency';

/**
 * The currency the portfolio shows: the user's last choice on this device,
 * otherwise one picked from the browser's languages. Storage can be blocked
 * (private browsing, strict privacy settings) or full, so every access is
 * guarded; without it, a choice lasts until the page reloads.
 *
 * Read on first render, which happens only in the browser: the portfolio
 * renders once Privy is ready, and Privy is never ready on the server.
 */
export function useCurrency(): readonly [CurrencyCode, (currency: CurrencyCode) => void] {
  const [currency, setCurrency] = useState<CurrencyCode>(
    () =>
      readStoredCurrency() ??
      defaultCurrency(navigator.languages, Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  const choose = useCallback((next: CurrencyCode) => {
    setCurrency(next);
    storeCurrency(next);
  }, []);
  return [currency, choose];
}

function readStoredCurrency(): CurrencyCode | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored !== null && isSupportedCurrency(stored) ? stored : null;
  } catch {
    // Storage is blocked: fall back to the browser's languages.
    return null;
  }
}

function storeCurrency(currency: CurrencyCode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, currency);
  } catch {
    // Storage is blocked or full: the choice holds until the page reloads.
  }
}
