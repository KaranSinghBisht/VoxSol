'use client';

import { shortAddress } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { TokenLogo } from '@/ui/token-logo';
import { initialOf, type CheckAmount, type CheckFacts } from './check-facts';

/** For a row the check draws large: off the screen, still read out in its place in the list. */
export const DRAWN_ABOVE = 'sr-only';

/**
 * An exact amount is never cut or rounded: a longer one is set smaller, so it
 * stays on one line on a phone, where the check sits inside a card.
 */
const SIZES: readonly (readonly [longest: number, size: string])[] = [
  [8, 'text-4xl @lg:text-5xl'],
  [9, 'text-3xl @lg:text-5xl'],
  [12, 'text-2xl @lg:text-4xl'],
  [14, 'text-xl @lg:text-4xl'],
];

function sizeOf(exact: string): string {
  const fits = SIZES.find(([longest]) => exact.length <= longest);
  return fits?.[1] ?? 'text-lg @lg:text-3xl';
}

function Amount({ label, amount }: { readonly label: string; readonly amount: CheckAmount }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground">{label}</p>
      <div className="flex items-center gap-3">
        <TokenLogo symbol={amount.symbol} className="size-11 @lg:size-14" />
        <p className={`wide min-w-0 leading-tight wrap-anywhere ${sizeOf(amount.exact)}`}>
          {amount.exact}
        </p>
      </div>
      {amount.rupees !== null && <p className="text-lg text-muted-foreground">{amount.rupees}</p>}
    </div>
  );
}

function Person({ contact }: { readonly contact: { name: string; address: string } }) {
  const t = useTranslations('Send');
  return (
    <div className="flex items-center gap-4">
      <span className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-xl font-semibold text-primary-foreground">
        {initialOf(contact.name)}
      </span>
      <div className="flex min-w-0 flex-col">
        <p className="text-sm text-muted-foreground">{t('recipient')}</p>
        <p className="text-xl leading-snug font-semibold wrap-anywhere">{contact.name}</p>
        <p className="font-mono text-sm text-muted-foreground">{shortAddress(contact.address)}</p>
      </div>
    </div>
  );
}

/**
 * The check at a glance: the exact amount in the wide face beside its
 * token's logo, about how many rupees that is, and who it goes to or what
 * comes back. The same picture the landing page's phone shows. A screen
 * reader gets these from the sentence and the list, once each, so the
 * drawing is hidden from it.
 */
export function CheckHero({ facts }: { readonly facts: CheckFacts }) {
  const send = useTranslations('Send');
  const swap = useTranslations('Swap');
  return (
    <div aria-hidden="true" className="@container">
      <div className="flex flex-col gap-5">
        <Amount
          label={facts.kind === 'send' ? send('sendsExactly') : swap('givesExactly')}
          amount={facts.gives}
        />
        <div className="border-t border-dashed border-border pt-5">
          {facts.kind === 'send' ? (
            <Person contact={facts.contact} />
          ) : (
            <Amount label={swap('getsAtLeast')} amount={facts.gets} />
          )}
        </div>
      </div>
    </div>
  );
}
