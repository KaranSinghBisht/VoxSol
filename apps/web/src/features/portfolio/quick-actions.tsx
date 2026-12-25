'use client';

import { useTranslations } from 'next-intl';
import type { ComponentType, ReactNode } from 'react';
import { ReceiveIcon, SendIcon, SwapIcon } from '@/ui/icons';
import { FOCUS } from '@/ui/styles';

/** On a phone, a third of the width each, icon over word; on a wide screen, buttons in a row. */
const TILE = `flex min-h-18 flex-col items-center justify-center gap-1.5 rounded-md px-1 text-center text-sm font-medium transition-[background-color,transform] active:scale-[0.98] sm:min-h-14 sm:flex-row sm:gap-2.5 sm:px-7 sm:text-lg ${FOCUS}`;
const FIRST = `${TILE} bg-primary text-primary-foreground hover:bg-primary/85`;
const OTHER = `${TILE} border border-border bg-card text-card-foreground hover:bg-muted`;

interface QuickActionsProps {
  readonly openSend: () => void;
  readonly openSwap: () => void;
}

/** Send, Swap and Add money under the balance. Add money jumps to the wallet's address. */
export function QuickActions({ openSend, openSwap }: QuickActionsProps) {
  const t = useTranslations('Sections');
  const receive = useTranslations('Receive');
  return (
    <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
      <TileButton icon={SendIcon} look={FIRST} onClick={openSend}>
        {t('send')}
      </TileButton>
      <TileButton icon={SwapIcon} look={OTHER} onClick={openSwap}>
        {t('swap')}
      </TileButton>
      <a href="#receive" className={OTHER}>
        <ReceiveIcon />
        {receive('title')}
      </a>
    </div>
  );
}

function TileButton({
  icon: TileIcon,
  look,
  onClick,
  children,
}: {
  readonly icon: ComponentType;
  readonly look: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button type="button" className={look} onClick={onClick}>
      <TileIcon />
      {children}
    </button>
  );
}
