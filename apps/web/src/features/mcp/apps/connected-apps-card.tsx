'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import type { AppEvent, AppsResponse, ConnectedApp } from './apps-api';
import { cardShows, eventKey } from './apps-model';
import { ConnectToClaude } from './connect-to-claude';
import { useConnectedApps, type DisconnectState } from './use-connected-apps';

/** A date and time in the page's language. */
function useWhen(): (iso: string) => string {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (iso) => format.format(new Date(iso));
}

/**
 * "Connected apps" on the home screen: each connection with its client's
 * name, when it was made and last used, and Disconnect, which ends it on
 * the server before the list reloads; the latest connection events; and,
 * while the Claude connection is switched on, how to connect Claude.
 * Hidden when there is nothing to show or no database to ask.
 */
export function ConnectedAppsCard() {
  const t = useTranslations('ConnectedApps');
  const auth = useTranslations('Auth');
  const titleId = useId();
  const { view, disconnecting, disconnect, reload } = useConnectedApps();
  if (view.state === 'loading' || view.state === 'hidden') return null;
  if (view.state === 'ready' && !cardShows(view.apps)) return null;
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t('title')}
      </h2>
      {view.state === 'failed' ? (
        <RetryNotice
          message={auth('serverError')}
          retryingMessage={auth('loading')}
          retrying={false}
          onRetry={reload}
        />
      ) : (
        <AppsBody apps={view.apps} disconnecting={disconnecting} disconnect={disconnect} />
      )}
    </section>
  );
}

interface AppsBodyProps {
  readonly apps: AppsResponse;
  readonly disconnecting: DisconnectState;
  readonly disconnect: (grantId: string) => void;
}

function AppsBody({ apps, disconnecting, disconnect }: AppsBodyProps) {
  const t = useTranslations('ConnectedApps');
  return (
    <>
      <p className="text-muted-foreground">{t('intro')}</p>
      {apps.apps.length === 0 ? (
        <p>{t('none')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {apps.apps.map((app) => (
            <AppRow key={app.grantId} app={app} state={disconnecting} disconnect={disconnect} />
          ))}
        </ul>
      )}
      {disconnecting.phase === 'done' && <p role="status">{t('disconnected')}</p>}
      {apps.events.length > 0 && <Events events={apps.events} />}
      {apps.offer !== null && <ConnectToClaude connectorUrl={apps.offer.connectorUrl} />}
    </>
  );
}

interface AppRowProps {
  readonly app: ConnectedApp;
  readonly state: DisconnectState;
  readonly disconnect: (grantId: string) => void;
}

function AppRow({ app, state, disconnect }: AppRowProps) {
  const t = useTranslations('ConnectedApps');
  const when = useWhen();
  const client = app.name ?? app.host;
  const working = state.phase === 'working' && state.grantId === app.grantId;
  const failed = state.phase === 'failed' && state.grantId === app.grantId;
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-border p-3">
      <p className="font-medium">{client}</p>
      <p className="text-sm">{t(app.scopes.includes('propose') ? 'canPropose' : 'canRead')}</p>
      <p className="text-sm text-muted-foreground">
        {t('connectedOn', { when: when(app.connectedAt) })}
      </p>
      <p className="text-sm text-muted-foreground">
        {app.lastUsedAt === null ? t('neverUsed') : t('lastUsed', { when: when(app.lastUsedAt) })}
      </p>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} mt-2 self-start aria-disabled:opacity-60`}
        aria-disabled={working}
        onClick={() => {
          if (!working) disconnect(app.grantId);
        }}
      >
        {working ? t('disconnecting') : t('disconnect', { client })}
      </button>
      {failed && <p role="alert">{t('disconnectFailed')}</p>}
    </li>
  );
}

function Events({ events }: { readonly events: readonly AppEvent[] }) {
  const t = useTranslations('ConnectedApps');
  const when = useWhen();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">{t('history')}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {events.map((event) => (
          <li key={`${event.grantId}-${event.at}-${event.kind}`}>
            {t(`event.${eventKey(event)}`, { client: event.name ?? t('unknownClient') })}{' '}
            <span className="text-muted-foreground">{when(event.at)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
