'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { ConsentScreen } from './consent-api';
import type { ConsentState } from './consent-flow';

type Shown = Extract<ConsentState, { readonly screen: unknown }>;

/** Exactly what a connection can read: one line per read tool (server/tools/registry.ts). */
const READ_ITEMS = [
  'readBalances',
  'readContacts',
  'readLimits',
  'readTokens',
  'readApprovals',
] as const;

interface ConsentScreenProps {
  readonly state: Shown;
  readonly decide: (approve: boolean) => void;
}

/**
 * The decision, in the order a person should read it: who is asking;
 * what it will read; what it can never do; where the browser goes next
 * (with the loopback warning for Claude Code); how to undo it; then, right
 * above two explicit buttons, that they should only go on if they started
 * this themselves on this device a moment ago, and refuse if a link or a
 * message brought them here (the forwarded-link risk in the README). Every word comes from the message files, and the only values
 * are the client's name from the compiled list and two host names the
 * server derived from it. Nothing the client sent appears here.
 */
export function ConsentScreenView({ state, decide }: ConsentScreenProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <WhoAsks screen={state.screen} titleId={titleId} />
      <WhatItReads screen={state.screen} />
      <WhereItGoes screen={state.screen} />
      <Decision state={state} decide={decide} />
    </section>
  );
}

function WhoAsks({
  screen,
  titleId,
}: {
  readonly screen: ConsentScreen;
  readonly titleId: string;
}) {
  const t = useTranslations('Connect');
  const client = screen.client.name;
  return (
    <>
      <h1 id={titleId} className="text-2xl font-bold tracking-tight">
        {t('title', { client })}
      </h1>
      <p className="text-muted-foreground">
        {t('clientFrom', { client, host: screen.client.host })}
      </p>
    </>
  );
}

function WhatItReads({ screen }: { readonly screen: ConsentScreen }) {
  const t = useTranslations('Connect');
  const client = screen.client.name;
  return (
    <>
      <h2 className="text-lg font-semibold">{t('canRead', { client })}</h2>
      <ul className="list-disc pl-5">
        {READ_ITEMS.map((item) => (
          <li key={item}>{t(item)}</li>
        ))}
      </ul>
      {screen.downgraded && <p>{t('readOnly', { client })}</p>}
      <p className="font-medium">{t('cannotMove', { client })}</p>
    </>
  );
}

function WhereItGoes({ screen }: { readonly screen: ConsentScreen }) {
  const t = useTranslations('Connect');
  const client = screen.client.name;
  return (
    <>
      {screen.loopback ? (
        <p role="alert" className="rounded-lg border border-border p-3 font-medium">
          {t('loopback')}
        </p>
      ) : (
        <p>{t('sendsTo', { host: screen.redirectHost })}</p>
      )}
      <p>{t('replaces', { client })}</p>
      <p className="text-muted-foreground">{t('disconnect', { client })}</p>
    </>
  );
}

/** Allow and Refuse: each counts once, and only from the screen (consent-flow.ts). */
function Decision({ state, decide }: ConsentScreenProps) {
  const t = useTranslations('Connect');
  const client = state.screen.client.name;
  const busy = state.phase !== 'screen';
  const tap = (approve: boolean) => () => {
    if (!busy) decide(approve);
  };
  return (
    <>
      <p className="rounded-lg border-2 border-border p-3 font-semibold">
        {t('onlyIfYouStarted', { client })}
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
          aria-disabled={busy}
          onClick={tap(true)}
        >
          {t('allow')}
        </button>
        <button
          type="button"
          className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
          aria-disabled={busy}
          onClick={tap(false)}
        >
          {t('refuse')}
        </button>
      </div>
      {state.phase === 'deciding' && <p role="status">{t('sending')}</p>}
      {state.phase === 'leaving' && (
        <p role="status">{t(state.approve ? 'leavingAllowed' : 'leavingRefused', { client })}</p>
      )}
    </>
  );
}
