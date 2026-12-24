'use client';

import { useTranslations } from 'next-intl';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { BookEntry } from '@/features/contacts/verify-book';
import { CheckedIcon } from '@/ui/icons';
import { CARD, GO_BUTTON, ON_FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { PermitSummary } from '../gate/summary';
import { SheetActions } from '../sheet-parts';
import { fitsFields, hasAmount, parsedAmounts, type AmountField, type AmountText } from './amounts';
import { ApproveFigures, CheckStep } from './check-step';
import type { SetupEvent, SetupNote, SetupState } from './model';
import { StepHead } from './parts';
import type { Review } from './review';
import type { ExitsReady, RunState } from './run-state';
import type { SetupScreen } from './screen';
import { AmountStep, CardStep, IntroStep, WhoStep } from './steps';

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
  readonly note: SetupNote | null;
  readonly exits: ExitsReady | null;
  readonly exitNote: boolean;
  readonly left: 'stopped' | 'home' | null;
  readonly busy: RunState['busy'];
  readonly onApprove: () => void;
  readonly onStop: () => void;
  readonly onMoveHome: () => void;
  readonly onConfirm: () => void;
  readonly onRetry: () => void;
  readonly onLookAgain: () => void;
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

function emptied(exits: ExitsReady | null): boolean {
  return exits?.stop === 'nothing' && exits.home === 'nothing';
}

/**
 * The ways out that have something to do: no Stop before the AI has a
 * permission, no Move home once the money is home. Both wait while a
 * transaction is on its way.
 */
function ExitButtons(props: FrameProps & { readonly main: boolean }) {
  const t = useTranslations('Allowance.setup');
  const { exits } = props;
  const off = props.busy !== null;
  if (exits === null) return <p role="status">{t('looking')}</p>;
  const stops = exits.stop === 'ready';
  const unread = exits.stop === 'unread' || exits.home === 'unread';
  return (
    <>
      <SheetActions>
        {stops && (
          <ExitButton main={props.main} off={off} onPress={props.onStop}>
            {t('stop')}
          </ExitButton>
        )}
        {exits.home === 'ready' && (
          <ExitButton main={props.main && !stops} off={off} onPress={props.onMoveHome}>
            {t('moveHome')}
          </ExitButton>
        )}
      </SheetActions>
      {unread && <Unread onAgain={props.onLookAgain} />}
    </>
  );
}

function ExitButton(props: {
  readonly main: boolean;
  readonly off: boolean;
  readonly onPress: () => void;
  readonly children: string;
}) {
  return (
    <button
      type="button"
      className={`${props.main ? PRIMARY_BUTTON : SECONDARY_BUTTON} aria-disabled:opacity-60`}
      aria-disabled={props.off}
      onClick={() => {
        if (!props.off) props.onPress();
      }}
    >
      {props.children}
    </button>
  );
}

/** The allowance, or one of its ways out, could not be checked. */
function Unread(props: { readonly onAgain: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <p role="status">{t('scanFailed')}</p>
      <button type="button" className={SECONDARY_BUTTON} onClick={props.onAgain}>
        {t('tryAgain')}
      </button>
    </>
  );
}

/** One sentence about how it ended, or what is being waited for. */
function Said(props: { readonly done?: boolean; readonly children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-3 font-medium">
      {props.done === true && <CheckedIcon />}
      <span>{props.children}</span>
    </p>
  );
}

/** That sentence in a box of its own, in place of the sheet. */
function Outcome(props: { readonly done?: boolean; readonly children: ReactNode }) {
  return (
    <section className={CARD}>
      <Said {...props} />
    </section>
  );
}

export function SetupFrame(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.screen === 'quiet') return <ScanFailed onAgain={props.onScanAgain} />;
  if (props.screen === 'card') {
    return (
      <>
        {props.left !== null && <Outcome done>{t(props.left)}</Outcome>}
        <CardStep
          onOpen={() => {
            props.dispatch({ type: 'open' });
          }}
        />
      </>
    );
  }
  if (props.screen === 'done') return <Outcome done>{t('ready')}</Outcome>;
  if (props.screen === 'confirming') return <Outcome>{t('checking')}</Outcome>;
  if (props.screen === 'uncertain') return <Uncertain dispatch={props.dispatch} />;
  return <SheetBody {...props} />;
}

/** A step nobody can vouch for. What the account shows takes this place, and Close goes by that too. */
function Uncertain(props: { readonly dispatch: Dispatch<SetupEvent> }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={CARD}>
      <Said>{t('uncertain')}</Said>
      <button type="button" className={SECONDARY_BUTTON} onClick={closeOf(props.dispatch)}>
        {t('close')}
      </button>
    </section>
  );
}

/** `paused` and `retry` say for themselves what happened. */
function noted(screen: SetupScreen): boolean {
  return screen !== 'paused' && screen !== 'retry';
}

function SheetBody(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  const what = props.state.changes.map((key) => changeLabel(key, t)).join(', ');
  return (
    <section className={`${ON_FIELD} gap-6 py-6 lg:px-8 lg:py-8`}>
      {props.note !== null && noted(props.screen) && <Said>{t(`note.${props.note}`)}</Said>}
      <SheetStep {...props} what={what} />
      {props.state.forgetKey && <p className="text-sm text-muted-foreground">{t('forget')}</p>}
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
  const ready = hasAmount(parsed) && props.fields !== null && !over && !props.noPrice;
  const next = (): void => {
    if (ready) props.dispatch({ type: 'next' });
  };
  return (
    <AmountStep
      fields={props.fields}
      amounts={props.amounts}
      noPrice={props.noPrice}
      over={over}
      ready={ready}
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

/** "Approval 1 of 3": each is its own passkey prompt, so the count is said before the first. */
function Count(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.review === null) return null;
  return (
    <p className="text-muted-foreground">
      {t('approve.count', {
        step: String(props.state.approvalIndex + 1),
        total: String(props.review.approvals),
      })}
    </p>
  );
}

/** What the sheet waits for: the passkey, or Solana. */
function Waiting(props: { readonly busy: RunState['busy'] }) {
  const t = useTranslations('Allowance.setup');
  if (props.busy === null) return null;
  return (
    <p role="status">{props.busy === 'signing' ? t('approve.signing') : t('approve.sending')}</p>
  );
}

function ApprovePane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.summary === null) return <p role="status">{t('approve.loading')}</p>;
  const off = props.busy !== null;
  const approve = (): void => {
    if (!off) props.onApprove();
  };
  return (
    <>
      <StepHead key={props.state.approvalIndex} step={4} title={t('approve.title')} />
      <Count {...props} />
      <ApproveFigures summary={props.summary} />
      <Waiting busy={props.busy} />
      <SheetActions>
        <button
          type="button"
          className={`${GO_BUTTON} min-h-14 text-lg aria-disabled:opacity-50`}
          aria-disabled={off}
          onClick={approve}
        >
          {t('approve.approve')}
        </button>
        {!off && (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} min-h-14`}
            onClick={closeOf(props.dispatch)}
          >
            {t('cancel')}
          </button>
        )}
      </SheetActions>
    </>
  );
}

function AgainPane(props: FrameProps & { readonly what: string }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <p role="alert" className="font-medium">
        {t('again', { what: props.what })}
      </p>
      {props.summary !== null && <ApproveFigures summary={props.summary} />}
      <button type="button" className={PRIMARY_BUTTON} onClick={props.onConfirm}>
        {t('continue')}
      </button>
    </>
  );
}

function RetryPane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  const landed = props.state.approvalIndex > 0;
  const off = props.busy !== null;
  return (
    <>
      <StepHead title={t(`note.${props.note ?? 'nothing'}`)} />
      <button
        type="button"
        className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={off}
        onClick={() => {
          if (!off) props.onRetry();
        }}
      >
        {t('tryAgain')}
      </button>
      <Waiting busy={props.busy} />
      {landed ? (
        <ExitButtons {...props} main={false} />
      ) : (
        <button type="button" className={SECONDARY_BUTTON} onClick={closeOf(props.dispatch)}>
          {t('cancel')}
        </button>
      )}
    </>
  );
}

/** Where a halfway setup stands: whether the AI can spend yet, and what an exit already did. */
function Standing(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  if (props.left !== null) return <Said done>{t(props.left)}</Said>;
  if (emptied(props.exits)) return <Said done>{t('home')}</Said>;
  return (
    <>
      <StepHead title={t('halfway')} />
      {props.exits?.stop === 'ready' && <p>{t('halfwayOn')}</p>}
      {props.exits?.stop === 'nothing' && <p>{t('halfwayOff')}</p>}
    </>
  );
}

function ExitsPane(props: FrameProps) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <Standing {...props} />
      {props.exitNote && (
        <p role="alert" className="font-medium">
          {t('again', { what: t('change.summary') })}
        </p>
      )}
      {props.exitNote && props.summary !== null && <ApproveFigures summary={props.summary} />}
      <Waiting busy={props.busy} />
      <ExitButtons {...props} main />
    </>
  );
}
