'use client';

import { useEffect, useState, type ComponentType } from 'react';
import { allowanceShown } from '../enabled';
import type { OfferProps } from './offer-props';

/** Nothing below is reached while the flag is false, and the offer is not imported. */
export function AllowanceOffer(props: OfferProps) {
  if (!allowanceShown()) return null;
  return (
    <OfferLoader
      userId={props.userId}
      wallet={props.wallet}
      requestId={props.requestId}
      pay={props.pay}
      trade={props.trade}
    />
  );
}

function OfferLoader(props: OfferProps) {
  const [Offer, setOffer] = useState<ComponentType<OfferProps> | null>(null);
  useEffect(() => {
    if (!allowanceShown()) return;
    let live = true;
    void import('./offer-live').then((mod) => {
      if (live) setOffer(() => mod.AllowanceOfferLive);
    });
    return () => {
      live = false;
    };
  }, []);
  if (Offer === null) return null;
  return (
    <Offer
      userId={props.userId}
      wallet={props.wallet}
      requestId={props.requestId}
      pay={props.pay}
      trade={props.trade}
    />
  );
}
