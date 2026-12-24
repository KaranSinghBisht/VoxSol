import { describe, expect, it } from 'vitest';
import { renderScreen, wordsOf } from '@/testing/render-screen';
import type { PinResult } from '../pin';
import { EMPTY_AMOUNTS } from '../setup/amounts';
import { SetupFrame } from '../setup/frame';
import { initialSetup, reduceSetup, type SetupState } from '../setup/model';
import type { Review } from '../setup/review';
import { setupScreen, type SetupScreen } from '../setup/screen';
import { pausedNow, swigAsk, swigChanged } from '../setup/swig-changed';

/** Two well-known public addresses that differ from each other early and late. */
const ROHIT = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const MOM = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

const REVIEW: Review = {
  lines: [
    { symbol: 'SOL', goesIn: '0.05', day: '0.02', all: '0.05' },
    { symbol: 'USDC', goesIn: '5', day: '1.5', all: '5' },
    { symbol: 'USDT', goesIn: '0', day: '0', all: '0' },
  ],
  pays: [
    { name: 'Rohit', address: ROHIT, symbol: 'USDC', amount: '0.75' },
    { name: 'Mom', address: MOM, symbol: 'USDC', amount: '0.75' },
  ],
  nobody: false,
  fee: '0.00006',
  floatSol: '0.01',
  approvals: 3,
};

const nothing = (): void => undefined;

function draw(
  screen: SetupScreen,
  locale: 'en' | 'hi' = 'en',
  state: SetupState = initialSetup('u', ROHIT),
): string {
  return renderScreen(
    <SetupFrame
      screen={screen}
      state={state}
      dispatch={nothing}
      contacts={[]}
      amounts={EMPTY_AMOUNTS}
      setAmounts={nothing}
      fields={null}
      noPrice={false}
      review={REVIEW}
      summary={null}
      note={null}
      exits={{ stop: 'ready', home: 'ready' }}
      exitNote={false}
      left={null}
      busy={null}
      onApprove={nothing}
      onStop={nothing}
      onMoveHome={nothing}
      onConfirm={nothing}
      onRetry={nothing}
      onLookAgain={nothing}
      onScanAgain={nothing}
    />,
    locale,
  );
}

describe('the step where the person checks who the AI may pay', () => {
  /**
   * Until 24 Dec 2026 the address sat inside a sentence that could not break,
   * so on a phone its last characters ran off the card and could not be read.
   */
  it.each(['en', 'hi'] as const)('shows every whole address, on a line that wraps (%s)', (lang) => {
    const markup = draw('check', lang);
    for (const address of [ROHIT, MOM]) {
      const line = new RegExp(`<p class="[^"]*\\bbreak-all\\b[^"]*">${address}</p>`);
      expect(markup).toMatch(line);
    }
  });

  it('says each amount is a limit for a day, beside the name it belongs to', () => {
    const words = wordsOf(draw('check'));
    expect(words).toContain(`Rohit may be paid up to 0.75 USDC a day ${ROHIT}`);
    expect(words).toContain(`Mom may be paid up to 0.75 USDC a day ${MOM}`);
    expect(wordsOf(draw('check', 'hi'))).toContain('एक दिन में');
  });
});

describe('setting up while Swig’s program is not the one VoxSol checked', () => {
  const opened = reduceSetup(initialSetup('u', ROHIT), { type: 'open' });

  it('says so at the first step, and offers nothing that cannot work', () => {
    expect(setupScreen('nothing', opened.phase, false, pausedNow(opened, true))).toBe('paused');
    for (const locale of ['en', 'hi'] as const) {
      const words = wordsOf(draw('paused', locale));
      expect(words).toContain('Swig');
      expect(words).not.toMatch(/Try again|Continue|Approve|फिर से कोशिश|मंज़ूर/);
    }
    expect(wordsOf(draw('paused'))).toContain('Nothing was sent');
  });

  it('says so in place of a Try again that would be refused again', () => {
    const failed = reduceSetup({ ...opened, phase: 'approve' }, { type: 'failed' });
    expect(setupScreen('nothing', failed.phase, true, false)).toBe('retry');
    expect(setupScreen('nothing', failed.phase, true, pausedNow(failed, true))).toBe('paused');
  });

  it('never hides the way to Stop or bring money home', () => {
    const second: SetupState = { ...opened, phase: 'approve', approvalIndex: 1 };
    expect(pausedNow(second, true)).toBe(false);
    for (const landing of ['halfway', 'follow'] as const) {
      expect(setupScreen(landing, 'intro', false, true)).toBe('exits');
    }
    expect(setupScreen('nothing', 'halfway', false, true)).toBe('exits');
    expect(setupScreen('ready', 'confirming', false, true)).toBe('done');
    expect(setupScreen('nothing', 'uncertain', false, true)).toBe('uncertain');
  });

  it('asks Solana when the sheet opens and again when a step fails, not on Home', () => {
    const closed = initialSetup('u', ROHIT);
    const failed = reduceSetup(opened, { type: 'failed' });
    const again = reduceSetup(failed, { type: 'retry' });
    const asked = [closed, opened, failed, again].map(swigAsk);
    expect(asked[0]).toBeNull();
    expect(new Set(asked).size).toBe(4);
    expect(swigAsk(reduceSetup(opened, { type: 'next' }))).toBe(asked[1]);
    expect(setupScreen('nothing', 'card', false, true)).toBe('card');
  });

  it('takes only a changed program for one: a read that failed is not a change', async () => {
    const answer = (pin: PinResult) => () => Promise.resolve(pin);
    expect(await swigChanged(answer({ ok: false, problem: 'pin_mismatch' }))).toBe(true);
    expect(await swigChanged(answer({ ok: false, problem: 'unavailable' }))).toBe(false);
    expect(await swigChanged(answer({ ok: true, slot: 1n, source: 'node' }))).toBe(false);
    expect(await swigChanged(() => Promise.reject(new Error('offline')))).toBe(false);
  });
});

describe('a scan that could not be made', () => {
  it('says what could not be checked, and lets the person ask again', () => {
    const words = wordsOf(draw('quiet'));
    expect(words).toContain('AI allowance');
    expect(words).toContain('Try again');
    expect(wordsOf(draw('quiet', 'hi'))).toContain('फिर से कोशिश करें');
  });
});
