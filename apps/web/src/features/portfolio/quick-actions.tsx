'use client';

import { useTranslations } from 'next-intl';
import type { ComponentType, ReactNode } from 'react';
import { ReceiveIcon, SendIcon, SwapIcon } from '@/ui/icons';

const TILE =
  'flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-md bg-card px-1 text-center text-sm font-medium text-card-foreground transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

interface QuickActionsProps {
  readonly openSend: () => void;
  readonly openSwap: () => void;
}

/** Send, Swap and Add money as square tiles under the balance. Add money jumps to the wallet's address. */
export function QuickActions({ openSend, openSwap }: QuickActionsProps) {
  const t = useTranslations('Sections');
  const receive = useTranslations('Receive');
  return (
    <div className="grid grid-cols-3 gap-1.5">
      <TileButton icon={SendIcon} onClick={openSend}>
        {t('send')}
      </TileButton>
      <TileButton icon={SwapIcon} onClick={openSwap}>
        {t('swap')}
      </TileButton>
      <a href="#receive" className={TILE}>
        <ReceiveIcon />
        {receive('title')}
      </a>
    </div>
  );
}

function TileButton({
  icon: TileIcon,
  onClick,
  children,
}: {
  readonly icon: ComponentType;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button type="button" className={TILE} onClick={onClick}>
      <TileIcon />
      {children}
    </button>
  );
}
