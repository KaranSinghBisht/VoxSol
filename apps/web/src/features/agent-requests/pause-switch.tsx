'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { TOGGLE } from '@/ui/styles';
import { pauseAction, type PauseView } from './pause-copy';

/** "Let connected apps ask". Off pauses, on resumes. The app's pause cannot be moved. */
export function AskPauseSwitch({
  view,
  working,
  failed,
  onAction,
}: {
  readonly view: PauseView;
  readonly working: boolean;
  readonly failed: boolean;
  readonly onAction: (action: 'pause' | 'resume') => void;
}) {
  const t = useTranslations('AgentRequests');
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="flex min-h-11 min-w-0 items-center gap-3">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className={TOGGLE}
          checked={view.on}
          disabled={view.disabled || working}
          onChange={(event) => {
            onTurn(view, event.target.checked, onAction);
          }}
        />
        <span className="font-medium">{t('switchLabel')}</span>
      </label>
      <p className="text-muted-foreground">{working ? t('switchWorking') : t(view.sentence)}</p>
      {failed && (
        <p role="alert" className="text-sm">
          {t('switchFailed')}
        </p>
      )}
    </div>
  );
}

function onTurn(
  view: PauseView,
  wantOn: boolean,
  onAction: (action: 'pause' | 'resume') => void,
): void {
  const action = pauseAction(view, wantOn);
  if (action !== 'none') onAction(action);
}
