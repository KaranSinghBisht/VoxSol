'use client';

import { useTranslations } from 'next-intl';
import type { Dispatch, SetStateAction } from 'react';
import type { BookEntry } from '@/features/contacts/verify-book';
import { CARD, ON_FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { PermitSummary } from '../gate/summary';
import { fitsFields, parsedAmounts, type AmountField, type AmountText } from './amounts';
import type { SetupEvent, SetupState } from './model';
import type { Review } from './review';
import { approveOffers, type SetupScreen } from './screen';
import { AmountStep, ApproveFigures, CardStep, CheckStep, IntroStep, WhoStep } from './steps';

type Copy = ReturnType<typeof useTranslations<'Allowance.setup'>>;

interface FrameProps {
  readonly screen: SetupScreen;
  readonly state: SetupState;
  readonly dispatch: Dispatch<SetupEvent>;
  readonly contacts: readonly BookEntry[];
  readonly amounts: AmountText;
  readonly setAmounts: Dispatch<SetStateAction<AmountText>>;
  readonly fields: readonly AmountField[] | null;
  readonly noPrice: boolean;
  readonly review: Review | null;
  readonly summary: PermitSummary | null;
  readonly quiet: boolean;
  readonly exitArmed: boolean;
  readonly exitNote: boolean;
  readonly left: 'stopped' | 'home' | null;
  readonly sending: boolean;
  readonly onApprove: () => void;
  readonly onStop: () => void;
  readonly onMoveHome: () => void;
  readonly onConfirm: () => void;
  readonly onScanAgain: () => void;
}

function changeLabel(key: string, t: Copy): string {
  if (key === 'fee') return t('change.fee');
  if (key === 'leaves') return t('change.leaves');
  if (key === 'deposits') return t('change.deposits');
  if (key === 'float') return t('change.float');
  return t('change.summary');
}

function amountKey(symbol: AmountField['symbol']): keyof AmountText {
  if (symbol === 'SOL') return 'sol';
  if (symbol === 'USDC') return 'usdc';
  return 'usdt';
}

function closeOf(dispatch: Dispatch<SetupEvent>): () => void {
  return () => {
    dispatch({ type: 'close' });
  };
}

function ExitButtons(props: {
  readonly armed: boolean;
  readonly onStop: () => void;
  readonly onHome: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  const stop = (): void => {
    if (props.armed) props.onStop();
  };
  const home = (): void => {
    if (props.armed) props.onHome();
  };
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={!props.armed}
        onClick={stop}
      >
        {t('stop')}
      </button>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={!props.armed}
        onClick={home}
      >
        {t('moveHome')}
      </button>
    </div>
  );
}

export function SetupFrame(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.left === 'stopped') return <p>{t('stopped')}</p>;
  if (props.left === 'home') return <p>{t('home')}</p>;
  if (props.screen === 'quiet') return <ScanFailed onAgain={props.onScanAgain} />;
  if (props.screen === 'card') {
    return (
      <CardStep
        onOpen={() => {
          props.dispatch({ type: 'open' });
        }}
      />
    );
  }
  if (props.screen === 'done') return <p>{t('ready')}</p>;
  if (props.screen === 'confirming') return <p role="status">{t('checking')}</p>;
  if (props.screen === 'uncertain') return <p role="status">{t('uncertain')}</p>;
  return <SheetBody {...props} />;
}

function SheetBody(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  const what = props.state.changes.map((key) => changeLabel(key, t)).join(', ');
  return (
    <section className={`${ON_FIELD} gap-4 pt-5 pb-6`}>
      {props.state.forgetKey && <p>{t('forget')}</p>}
      {props.quiet && props.screen !== 'paused' && <p role="status">{t('quiet')}</p>}
      <SheetStep {...props} what={what} />
    </section>
  );
}

function SheetStep(props: FrameProps & { readonly what: string }) {
  if (props.screen === 'intro') return <IntroPane dispatch={props.dispatch} />;
  if (props.screen === 'who') return <WhoPane {...props} />;
  if (props.screen === 'amount') return <AmountPane {...props} />;
  if (props.screen === 'check') return <CheckPane {...props} />;
  if (props.screen === 'approve') return <ApprovePane {...props} />;
  if (props.screen === 'again') return <AgainPane {...props} />;
  if (props.screen === 'exits') return <ExitsPane {...props} />;
  if (props.screen === 'retry') return <RetryPane {...props} />;
  if (props.screen === 'paused') return <PausedPane dispatch={props.dispatch} />;
  return null;
}

/** The scan of the person's allowance failed, so nothing about it can be said or offered. */
function ScanFailed(props: { readonly onAgain: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={CARD}>
      <p role="status">{t('scanFailed')}</p>
      <button type="button" className={SECONDARY_BUTTON} onClick={props.onAgain}>
        {t('tryAgain')}
      </button>
    </section>
  );
}

/** Swig's program changed. There is no Try again: only VoxSol checking the new one ends this. */
function PausedPane(props: { readonly dispatch: Dispatch<SetupEvent> }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <p role="status">{t('paused')}</p>
      <button type="button" className={SECONDARY_BUTTON} onClick={closeOf(props.dispatch)}>
        {t('close')}
      </button>
    </>
  );
}

function IntroPane(props: { readonly dispatch: Dispatch<SetupEvent> }) {
  return (
    <IntroStep
      onNext={() => {
        props.dispatch({ type: 'next' });
      }}
      onClose={closeOf(props.dispatch)}
    />
  );
}

function WhoPane(props: FrameProps) {
  return (
    <WhoStep
      contacts={props.contacts}
      selected={props.state.selected}
      onToggle={(address) => {
        props.dispatch({ type: 'toggle', address });
      }}
      onNobody={() => {
        props.dispatch({ type: 'nobody' });
      }}
      onNext={() => {
        props.dispatch({ type: 'next' });
      }}
      onClose={closeOf(props.dispatch)}
    />
  );
}

function AmountPane(props: FrameProps) {
  const parsed = parsedAmounts(props.amounts);
  const most = props.fields?.map((field) => field.mostBase) ?? [];
  const values = parsed === null ? [] : [parsed.sol, parsed.usdc, parsed.usdt];
  const over = parsed !== null && props.fields !== null && !fitsFields(values, most);
  const next = (): void => {
    if (parsed === null || props.fields === null || over || props.noPrice) return;
    props.dispatch({ type: 'next' });
  };
  return (
    <AmountStep
      fields={props.fields}
      amounts={props.amounts}
      noPrice={props.noPrice}
      over={over}
      onChange={(symbol, value) => {
        props.setAmounts((current) => ({ ...current, [amountKey(symbol)]: value }));
      }}
      onNext={next}
      onClose={closeOf(props.dispatch)}
    />
  );
}

function CheckPane(props: FrameProps) {
  return (
    <CheckStep
      review={props.review}
      busy={false}
      onNext={() => {
        props.dispatch({ type: 'begin' });
      }}
      onClose={closeOf(props.dispatch)}
    />
  );
}

function Sending(props: { readonly shown: boolean }) {
  const t = useTranslations('Allowance.setup');
  return props.shown ? <p role="status">{t('approve.sending')}</p> : null;
}

function ApprovePane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.summary === null) return <p role="status">{t('approve.loading')}</p>;
  const approve = (): void => {
    if (!props.sending) props.onApprove();
  };
  return (
    <>
      <h2 className="text-lg font-semibold">{t('approve.title')}</h2>
      <ApproveFigures summary={props.summary} />
      <Sending shown={props.sending} />
      <button
        type="button"
        className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={props.sending}
        onClick={approve}
      >
        {t('approve.approve')}
      </button>
      {!props.sending && (
        <button type="button" className={SECONDARY_BUTTON} onClick={closeOf(props.dispatch)}>
          {t('cancel')}
        </button>
      )}
    </>
  );
}

function AgainPane(props: FrameProps & { readonly what: string }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <p role="alert">{t('again', { what: props.what })}</p>
      {props.summary !== null && <ApproveFigures summary={props.summary} />}
      <button type="button" className={PRIMARY_BUTTON} onClick={props.onConfirm}>
        {t('continue')}
      </button>
    </>
  );
}

function RetryPane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  const offers = approveOffers(true);
  const again = (): void => {
    props.dispatch({ type: 'retry' });
  };
  return (
    <>
      <p role="status">{t('quiet')}</p>
      {offers.includes('again') ? (
        <button type="button" className={PRIMARY_BUTTON} onClick={again}>
          {t('tryAgain')}
        </button>
      ) : null}
      <Sending shown={props.sending} />
      {offers.includes('stop') ? (
        <ExitButtons
          armed={props.exitArmed && !props.sending}
          onStop={props.onStop}
          onHome={props.onMoveHome}
        />
      ) : null}
    </>
  );
}
function ExitsPane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <h2 className="text-lg font-semibold">{t('halfway')}</h2>
      {props.exitNote && <p role="alert">{t('again', { what: t('change.summary') })}</p>}
      {props.summary !== null && <ApproveFigures summary={props.summary} />}
      <Sending shown={props.sending} />
      <ExitButtons
        armed={props.exitArmed && !props.sending}
        onStop={props.onStop}
        onHome={props.onMoveHome}
      />
    </>
  );
}
