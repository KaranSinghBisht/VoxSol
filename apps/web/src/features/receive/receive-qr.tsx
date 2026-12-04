'use client';

import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useId, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';

/**
 * A QR code of the wallet address, behind a show/hide toggle, and what to
 * know before sending to it: Solana only, and some SOL along with USDC, then
 * why. The user's SOL pays only for the user's own transactions: an exchange
 * that opens this wallet's USDC account pays for that itself. The fee
 * figures were checked on 4 Dec 2026: 5,000 lamports per signature, and
 * 1,488,440 lamports for a 165-byte token account, from mainnet's Rent
 * sysvar at 5,080 lamports per byte. The code holds the bare address, not
 * a solana: URI: exchange withdrawal screens scan for a plain address.
 * It is always black on white with the standard 4-module quiet zone, in dark
 * mode too, because scanners need that contrast.
 */
export function ReceiveQr({ address }: { readonly address: string }) {
  const t = useTranslations('Receive');
  const [shown, setShown] = useState(false);
  const panelId = useId();

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        aria-expanded={shown}
        aria-controls={panelId}
        onClick={() => {
          setShown((current) => !current);
        }}
      >
        {shown ? t('hideQr') : t('showQr')}
      </button>
      <div id={panelId} hidden={!shown}>
        {shown && (
          <QRCodeSVG
            value={address}
            size={240}
            level="M"
            marginSize={4}
            bgColor="#ffffff"
            fgColor="#000000"
            aria-label={t('qrLabel')}
            className="h-auto w-full max-w-60 rounded-lg"
          />
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t('networkNote')}</p>
      <p className="text-sm text-muted-foreground">{t('exchangeNote')}</p>
      <p className="text-sm text-muted-foreground">{t('feeNote')}</p>
    </div>
  );
}
