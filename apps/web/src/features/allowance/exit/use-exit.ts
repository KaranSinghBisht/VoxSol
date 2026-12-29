'use client';

import { isAddress, type Address } from '@solana/kit';
import { useLocale } from 'next-intl';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import * as z from 'zod';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { useBrowserChain } from '@/features/chain/chain-provider';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  subscribePortfolio,
  type PortfolioSnapshot,
} from '@/features/portfolio/loaded-holdings';
import type { Signed } from '@/features/signing/prompt-then-sign';
import type { LatestPermit, SignedPermit } from '@/features/signing/sign-allowance';
import { useSigner } from '@/features/signing/use-signer';
import type { AllowancePermit } from '../gate/permit';
import { liveExitDeps } from './exit-live';
import { createExitMachine, type ExitMachine } from './exit-state';
import type { ExitScreen } from './exit-view';

const BLANK: ExitScreen = { kind: 'blank', retryOnFocus: false };

const Session = z.object({ userId: z.string().min(1), wallet: z.string().min(1) });

interface LiveSlot {
  sign(permit: AllowancePermit, latest: LatestPermit): Promise<Signed<SignedPermit>>;
  language(): 'en' | 'hi';
}

/**
 * The signer object is new every render, and recreating the machine would
 * drop an exit that is already on its way. The machine looks this up when
 * a tap signs, so the latest signer is the one that runs.
 */
const slots = new Map<number, LiveSlot>();
let nextSlot = 0;

function sessionOf(userId: string, wallet: string): { userId: string; wallet: Address } | null {
  const parsed = Session.safeParse({ userId, wallet });
  if (!parsed.success || !isAddress(parsed.data.wallet)) return null;
  return { userId: parsed.data.userId, wallet: parsed.data.wallet };
}

function freshSlot(): LiveSlot {
  return {
    sign: () => Promise.resolve({ ok: false, failure: 'wallet_unavailable' }),
    language: () => 'en',
  };
}

function takeSlot(): number {
  const id = nextSlot;
  nextSlot += 1;
  slots.set(id, freshSlot());
  return id;
}

function useLiveSlot(): number {
  const signer = useSigner();
  const locale = useLocale();
  const id = useState(takeSlot)[0];
  useEffect(() => {
    slots.set(id, {
      sign: (permit, latest) => signer.signAllowance(permit, latest),
      language: () => (locale === 'hi' ? 'hi' : 'en'),
    });
  });
  useEffect(
    () => () => {
      slots.delete(id);
    },
    [id],
  );
  return id;
}

function signOf(
  id: number,
  permit: AllowancePermit,
  latest: LatestPermit,
): Promise<Signed<SignedPermit>> {
  const slot = slots.get(id);
  if (slot === undefined) return Promise.resolve({ ok: false, failure: 'wallet_unavailable' });
  return slot.sign(permit, latest);
}

function languageOf(id: number): 'en' | 'hi' {
  const slot = slots.get(id);
  if (slot === undefined) return 'en';
  return slot.language();
}

function usePortfolio(): PortfolioSnapshot {
  return useSyncExternalStore(subscribePortfolio, portfolioSnapshot, portfolioServerSnapshot);
}

function createLive(userId: string, wallet: string, chain: BrowserChain, slot: number) {
  const session = sessionOf(userId, wallet);
  if (session === null) return null;
  return createExitMachine(
    liveExitDeps({
      userId: session.userId,
      wallet: session.wallet,
      chain,
      sign: (permit, latest) => signOf(slot, permit, latest),
      language: () => languageOf(slot),
    }),
  );
}

/** One machine per user and wallet. Signing out forgets a permit that has not landed. */
export function useExit(userId: string, wallet: string): ExitMachine | null {
  const chain = useBrowserChain();
  const slot = useLiveSlot();
  const machine = useMemo(
    () => createLive(userId, wallet, chain, slot),
    [userId, wallet, chain, slot],
  );
  useEffect(() => {
    if (machine === null) return;
    machine.start();
    return () => {
      machine.forget();
    };
  }, [machine]);
  return machine;
}

/** The screen, redrawn when the machine, the language, or the portfolio's prices change. */
export function useExitScreen(
  userId: string,
  wallet: string,
): {
  readonly machine: ExitMachine | null;
  readonly screen: ExitScreen;
} {
  const machine = useExit(userId, wallet);
  const portfolio = usePortfolio();
  const locale = useLocale();
  const [screen, setScreen] = useState<ExitScreen>(BLANK);
  useEffect(() => {
    if (machine === null) return;
    const paint = () => {
      setScreen(machine.screen());
    };
    paint();
    return machine.subscribe(paint);
  }, [machine, portfolio, locale]);
  useEffect(() => {
    if (machine === null) return;
    const onFocus = () => {
      machine.focus();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [machine]);
  return { machine, screen: machine === null ? BLANK : screen };
}
