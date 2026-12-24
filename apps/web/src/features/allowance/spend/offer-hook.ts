'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { Holdings } from '@/features/portfolio/holdings';
import type { PortfolioView } from '@/features/portfolio/portfolio-view';
import { useCurrency } from '@/features/portfolio/use-currency';
import { usePortfolio } from '@/features/portfolio/use-portfolio';
import { bookOf } from '../prices';
import { acknowledge, type SpendMachine } from './machine';
import { begin, cancelSheet, lookInput, resume, sheetLocked, tap } from './offer-actions';
import { createBag, type Bag, type OfferSets } from './offer-bag';
import { buttonLook, type ButtonLook } from './offer-look';
import { formKey, offerView, type OfferModel, type Sentence, type SheetLabel } from './offer-model';
import type { OfferProps } from './offer-props';

function holdingsOf(view: PortfolioView): Holdings | null {
  if (view.state === 'ready' || view.state === 'refreshing') return view.holdings;
  return null;
}

function holdingsStamp(holdings: Holdings | null): string {
  if (holdings === null) return '';
  const prices = holdings.tokens
    .map((token) => `${token.symbol}:${token.price === null ? '' : String(token.price)}`)
    .join('|');
  return `${holdings.currency}:${prices}`;
}

/** Copied after render, before a tap can run, so the click reads this form. */
function copyProps(
  held: Bag,
  props: OfferProps,
  chain: BrowserChain,
  holdings: Holdings | null,
): void {
  held.chain = chain;
  held.holdings = holdings;
  held.userId = props.userId;
  held.pay = props.pay;
  held.trade = props.trade;
  held.requestId = props.requestId;
  held.onClaim = props.onClaim;
}

/** Another form. A sheet, or a word about the old one, is not shown for it. */
function formChanged(held: Bag, sets: OfferSets): void {
  // A sheet still being prepared is for the old form: nobody is shown it.
  held.work?.abort();
  const keep = held.sentence === 'cannotTellPay' || held.sentence === 'cannotTellTrade';
  sets.machine(null);
  sets.label(null);
  if (!keep) sets.sentence(null);
}

/**
 * The same form, and the ask it was filled from is over: paid from here, run
 * out, or taken back. A sheet nobody approved was for that ask, and closes.
 * How a payment ended stays, or the same payment would be offered again.
 */
function askChanged(held: Bag, sets: OfferSets): void {
  held.work?.abort();
  if (held.machine?.phase === 'following') return;
  sets.machine(null);
  sets.label(null);
}

/** What the offer was last drawn for. */
interface Seen {
  readonly form: string;
  readonly requestId: string | null;
}

function useOfferLook(
  bag: RefObject<Bag>,
  sets: OfferSets,
  machine: SpendMachine | null,
  sentence: Sentence | null,
  { form, requestId }: Seen,
  stamp: string,
): void {
  const seen = useRef<Seen | null>(null);
  const locked = sheetLocked(machine, sentence, bag.current.busy);
  useEffect(() => {
    if (locked) return;
    const held = bag.current;
    const before = seen.current;
    seen.current = { form, requestId };
    if (before?.form !== form) formChanged(held, sets);
    else if (before.requestId !== requestId) askChanged(held, sets);
    const controller = new AbortController();
    let live = true;
    const input = lookInput(held, controller.signal);
    if (input === null) {
      sets.look({ kind: 'hidden' });
      return () => {
        controller.abort();
      };
    }
    void buttonLook(input).then((next) => {
      if (live) sets.look(next);
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [bag, sets, form, requestId, stamp, locked]);
}

function ackOffer(held: Bag, sets: OfferSets): void {
  const state = held.machine;
  if (state === null) return;
  sets.machine(acknowledge(state));
}

function useBoundActions(
  bag: RefObject<Bag>,
  sets: OfferSets,
  setOpening: (opening: boolean) => void,
) {
  const onOpen = useCallback(() => {
    setOpening(true);
    void begin(bag.current, sets).finally(() => {
      setOpening(false);
    });
  }, [bag, sets, setOpening]);
  const onApprove = useCallback(() => {
    tap(bag.current, sets);
  }, [bag, sets]);
  const onAck = useCallback(() => {
    ackOffer(bag.current, sets);
  }, [bag, sets]);
  const onCancel = useCallback(() => {
    cancelSheet(bag.current, sets);
  }, [bag, sets]);
  return { onOpen, onApprove, onAck, onCancel };
}

/** The ref and the state drawn from it. Writes stay in this hook, which owns the ref. */
function useSpendBag() {
  const bag = useRef(createBag());
  const [machine, setMachine] = useState<SpendMachine | null>(null);
  const [sentence, setSentence] = useState<Sentence | null>(null);
  const [look, setLook] = useState<ButtonLook>({ kind: 'hidden' });
  const [settled, setSettled] = useState(false);
  const [opening, setOpening] = useState(false);
  const [label, setLabel] = useState<SheetLabel | null>(null);
  const rememberLook = useCallback((next: ButtonLook) => {
    setLook(next);
    setSettled(true);
  }, []);
  const rememberMachine = useCallback((next: SpendMachine | null) => {
    bag.current.machine = next;
    setMachine(next);
  }, []);
  const rememberSentence = useCallback((next: Sentence | null) => {
    bag.current.sentence = next;
    setSentence(next);
  }, []);
  const sets = useMemo(
    (): OfferSets => ({
      machine: rememberMachine,
      sentence: rememberSentence,
      look: rememberLook,
      label: setLabel,
    }),
    [rememberMachine, rememberSentence, rememberLook, setLabel],
  );
  useEffect(() => {
    const held = bag.current;
    held.live = true;
    return () => {
      held.live = false;
      held.work?.abort();
      held.follow.abort();
    };
  }, [bag]);
  return { bag, machine, sentence, look, settled, opening, setOpening, label, sets };
}

/** The offer. The device key is loaded before the sheet, and the tap signs with nothing awaited first. */
export function useAllowanceOffer(props: OfferProps): OfferModel {
  const chain = useBrowserChain();
  const [currency] = useCurrency();
  const portfolio = usePortfolio(props.userId, props.wallet, currency);
  const held = useSpendBag();
  const holdings = holdingsOf(portfolio.view);
  const { label } = held;
  // A sheet that opened before any price had come takes the first that do. Then its worths stand still.
  if (label?.prices === null && holdings !== null) {
    held.sets.label({ ...label, prices: bookOf(holdings) });
  }
  useEffect(() => {
    copyProps(held.bag.current, props, chain, holdings);
  }, [held.bag, props, chain, holdings]);
  useEffect(() => {
    const bag = held.bag.current;
    void resume(bag, held.sets);
    return () => {
      bag.follow.abort();
    };
  }, [held.bag, held.sets, props.userId]);
  useOfferLook(
    held.bag,
    held.sets,
    held.machine,
    held.sentence,
    { form: formKey(props), requestId: props.requestId },
    holdingsStamp(holdings),
  );
  const actions = useBoundActions(held.bag, held.sets, held.setOpening);
  return offerView({
    machine: held.machine,
    sentence: held.sentence,
    look: held.look,
    settled: held.settled,
    opening: held.opening,
    label,
    ...actions,
  });
}
