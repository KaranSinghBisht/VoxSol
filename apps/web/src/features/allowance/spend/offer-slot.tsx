'use client';

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { allowanceShown } from '../enabled';
import type { OfferProps } from './offer-props';

/** Nothing below is reached while the flag is false, and the offer is not imported. */
export function AllowanceOffer(props: OfferProps) {
  if (!allowanceShown()) return <NotShown onStatus={props.onStatus} />;
  return <OfferLoader {...props} />;
}

/** With the flag off the allowance can't pay, so the screen's main-wallet button leads. */
function NotShown({ onStatus }: { readonly onStatus: OfferProps['onStatus'] }) {
  useEffect(() => {
    onStatus?.('none');
  }, [onStatus]);
  return null;
}

function OfferLoader(props: OfferProps) {
  const [Offer, setOffer] = useState<ComponentType<OfferProps> | null>(null);
  const status = useRef(props.onStatus);
  useEffect(() => {
    status.current = props.onStatus;
  }, [props.onStatus]);
  useEffect(() => {
    if (!allowanceShown()) return;
    let live = true;
    void import('./offer-live').then(
      (mod) => {
        if (live) setOffer(() => mod.AllowanceOfferLive);
      },
      () => {
        if (live) status.current?.('none');
      },
    );
    return () => {
      live = false;
    };
  }, []);
  if (Offer === null) return null;
  return <Offer {...props} />;
}
