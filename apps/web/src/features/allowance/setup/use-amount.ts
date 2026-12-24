'use client';

import { useEffect, useState } from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { Holdings } from '@/features/portfolio/holdings';
import type { PortfolioView } from '@/features/portfolio/portfolio-view';
import { usePortfolio } from '@/features/portfolio/use-portfolio';
import { ALLOWANCE_TOKENS } from '../constants';
import { sizeAllowance } from '../sizing';
import { parseAmount, fieldsFor, type AmountField, type HeldAmounts } from './amounts';
import { knownRents } from './chain-reads';
import { fieldShape } from './field-shape';
import { readFeed, type Feed } from './prices';
import { solRoom } from './reserve';

export interface AmountBase {
  readonly feed: Feed;
  readonly rents: bigint;
  readonly held: HeldAmounts;
  /** How many transactions the funded shape takes. The field keeps their earlier fees. */
  readonly transactions: number;
}

interface Slot {
  readonly holdings: Holdings;
  readonly contactKey: string;
  readonly base: AmountBase | null;
}

function holdingsOf(view: PortfolioView): Holdings | null {
  if (view.state === 'ready' || view.state === 'refreshing') return view.holdings;
  return null;
}

function heldOf(holdings: Holdings): HeldAmounts {
  const amount = (symbol: 'SOL' | 'USDC' | 'USDT'): bigint => {
    const row = holdings.tokens.find((token) => token.symbol === symbol);
    const decimals = ALLOWANCE_TOKENS.find((token) => token.symbol === symbol)?.decimals ?? 0;
    if (row === undefined) return 0n;
    return parseAmount(row.amount, decimals) ?? 0n;
  };
  return { SOL: amount('SOL'), USDC: amount('USDC'), USDT: amount('USDT') };
}

async function loadBase(
  chain: Parameters<typeof readFeed>[0],
  holdings: Holdings,
  wallet: string,
  contactKey: string,
): Promise<AmountBase | null> {
  const feed = await readFeed(chain, holdings);
  if (feed === null) return null;
  const shape = await fieldShape(wallet, contactKey, feed.quote, feed.sol);
  if (shape === null) return null;
  const rents = await knownRents(chain, shape.bytes);
  if (rents === null) return null;
  return { feed, rents, held: heldOf(holdings), transactions: shape.transactions };
}

function loaded(slot: Slot | null, holdings: Holdings, contactKey: string): AmountBase | null {
  if (slot === null || slot.holdings !== holdings || slot.contactKey !== contactKey) return null;
  return slot.base;
}

function priced(
  state: PortfolioView['state'],
  holdings: Holdings | null,
  slot: Slot | null,
  contactKey: string,
): { fields: AmountField[] | null; noPrice: boolean; base: AmountBase | null } {
  if (holdings === null) return { fields: null, noPrice: state !== 'loading', base: null };
  const base = loaded(slot, holdings, contactKey);
  const same = slot !== null && slot.holdings === holdings && slot.contactKey === contactKey;
  if (base === null) return { fields: null, noPrice: same, base: null };
  const sized = sizeAllowance(base.feed.quote, base.feed.sol, contactKey !== '');
  if (!sized.ok) return { fields: null, noPrice: true, base };
  const spendable = solRoom(base.held.SOL, base.rents, base.transactions);
  return { fields: fieldsFor(sized.value, base.held, spendable), noPrice: false, base };
}

/**
 * Ceilings for the amount step. `contactKey` is the chosen addresses, one per
 * line. Home can stay open for hours before the sheet is, so the balances and
 * prices are asked for again each time it opens.
 */
export function useAmountFacts(
  userId: string,
  wallet: string,
  contactKey: string,
  open: boolean,
): { fields: AmountField[] | null; noPrice: boolean; base: AmountBase | null } {
  const chain = useBrowserChain();
  const portfolio = usePortfolio(userId, wallet, 'INR');
  const { refresh } = portfolio;
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);
  const holdings = holdingsOf(portfolio.view);
  const [slot, setSlot] = useState<Slot | null>(null);
  useEffect(() => {
    if (holdings === null) return;
    let live = true;
    const asked = holdings;
    const key = contactKey;
    void loadBase(chain, asked, wallet, key).then((loadedBase) => {
      if (live) setSlot({ holdings: asked, contactKey: key, base: loadedBase });
    });
    return () => {
      live = false;
    };
  }, [chain, holdings, wallet, contactKey]);
  return priced(portfolio.view.state, holdings, slot, contactKey);
}
