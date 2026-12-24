'use client';

import { useEffect } from 'react';
import type { CurrencyCode } from './currencies';
import { publishPortfolio, snapshotOf } from './loaded-holdings';
import { askAfterMoves } from './money-moved';
import { useCurrency } from './use-currency';
import { usePortfolio, type Portfolio } from './use-portfolio';

export interface SharedPortfolio extends Portfolio {
  readonly currency: CurrencyCode;
  readonly setCurrency: (currency: CurrencyCode) => void;
}

/**
 * The balances in the currency they chose, loaded here and shared with what
 * answers from them (loaded-holdings.ts): a typed or spoken question, and the
 * sheet that empties the AI allowance. One screen at a time does this, and
 * takes its answer away with it.
 */
export function useSharedPortfolio(userId: string, address: string): SharedPortfolio {
  const [currency, setCurrency] = useCurrency();
  const { view, refresh } = usePortfolio(userId, address, currency);
  useEffect(() => askAfterMoves(refresh), [refresh]);
  useEffect(() => {
    publishPortfolio(snapshotOf(view));
  }, [view]);
  useEffect(
    () => () => {
      publishPortfolio({ status: 'pending' });
    },
    [],
  );
  return { view, refresh, currency, setCurrency };
}

/**
 * Loads the balances where Home, which shows them, is not on screen. Until
 * 24 Dec 2026 nothing did, so a price or a balance asked by voice was always
 * answered with "Your balances haven't loaded yet".
 */
export function PortfolioElsewhere({
  userId,
  address,
}: {
  readonly userId: string;
  readonly address: string;
}) {
  useSharedPortfolio(userId, address);
  return null;
}
