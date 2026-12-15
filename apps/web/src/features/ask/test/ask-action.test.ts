import { readFileSync } from 'node:fs';
import type { Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { statusOf, offerView, type ViewState } from '@/features/allowance/spend/offer-model';
import { mainButtonOf } from '@/features/send/send-form';
import { createCommandHandoff, START_FRESH_MS } from '@/features/voice/command-handoff';
import { askedOf } from '../ask-action';

const MUMMY = { name: 'Mummy', address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address };
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('what Ask does with a payment or a swap (15 Dec)', () => {
  it('pays the address from the verified book, never one from the words', () => {
    expect(askedOf('send', 'send 0.5 usdc to mummy', [MUMMY])).toEqual({
      pay: { contact: MUMMY.address, name: 'Mummy', token: 'USDC', value: '0.5', unit: 'token' },
      trade: null,
    });
    expect(askedOf('send', 'send 0.5 usdc to Rahul', [MUMMY])).toBeNull();
    expect(askedOf('send', 'Mummy ko 500 rupaye ka SOL bhejo', [MUMMY])).toBeNull();
  });

  it('reads a swap with the same parser as Swap', () => {
    expect(askedOf('swap', 'swap 0.003 sol to usdc', [])).toEqual({
      pay: null,
      trade: { from: 'SOL', to: 'USDC', value: '0.003', unit: 'token' },
    });
    expect(askedOf('swap', 'send 1 SOL to Mummy', [MUMMY])).toBeNull();
  });
});

function view(over: Partial<ViewState>): ViewState {
  const none = () => undefined;
  return {
    machine: null,
    sentence: null,
    look: { kind: 'hidden' },
    settled: true,
    opening: false,
    label: null,
    onOpen: none,
    onApprove: none,
    onAck: none,
    onCancel: none,
    ...over,
  };
}

describe('where the main wallet goes beside the allowance', () => {
  const ready = { kind: 'ready', left: 3137254n, symbol: 'USDC', decimals: 6 } as const;

  it('waits for the first look, then leads only when the allowance cannot pay', () => {
    expect(statusOf(offerView(view({ settled: false })))).toBe('looking');
    expect(statusOf(offerView(view({})))).toBe('none');
    expect(statusOf(offerView(view({ look: { kind: 'note', note: 'fee_low' } })))).toBe('none');
    expect(statusOf(offerView(view({ look: ready })))).toBe('offer');
    expect(statusOf(offerView(view({ look: ready, sentence: 'notSent' })))).toBe('offer');
    expect(statusOf(offerView(view({ sentence: 'failed' })))).toBe('none');
    expect(statusOf(offerView(view({ look: ready, sentence: 'confirmed' })))).toBe('settled');
    expect(statusOf(offerView(view({ sentence: 'cannotTellPay' })))).toBe('settled');
  });

  it('names the main wallet when the allowance leads, and hides it while its sheet is open', () => {
    expect(mainButtonOf('looking')).toBe('lead');
    expect(mainButtonOf('none')).toBe('lead');
    expect(mainButtonOf('offer')).toBe('instead');
    expect(mainButtonOf('sheet')).toBe('hidden');
    expect(mainButtonOf('settled')).toBe('hidden');
  });

  it('keeps the tap that opens the sheet visible while it is being checked', () => {
    const model = offerView(view({ look: ready, opening: true }));
    expect(model.kind === 'button' && model.opening).toBe(true);
  });
});

describe('a Swig upgrade the pin does not match (15 Dec)', () => {
  it('says the allowance is paused instead of offering a tap the gate refuses', () => {
    const look = read('../../allowance/spend/offer-look.ts');
    const pin = look.indexOf("loaded.pin.problem === 'pin_mismatch'");
    expect(pin).toBeGreaterThan(-1);
    expect(look.indexOf("return { kind: 'note', note: 'paused' }", pin)).toBeGreaterThan(pin);
    expect(pin).toBeLessThan(look.indexOf('await canSpend('));
    const paused = offerView(view({ look: { kind: 'note', note: 'paused' } }));
    expect(paused).toEqual({ kind: 'note', note: 'paused', sentence: null });
    expect(statusOf(paused)).toBe('none');
    expect(read('../../allowance/spend/offer-live.tsx')).toContain("paused: 'paused'");
  });
});

describe('the hand-off to Send and Swap', () => {
  it('starts the check only when "from my main wallet" was tapped, for that user and screen', () => {
    const handoff = createCommandHandoff('did:privy:a');
    handoff.put('send', 'send 0.5 usdc to mummy');
    expect(handoff.starts('did:privy:a', 'send')).toBe(false);
    handoff.put('send', 'send 0.5 usdc to mummy', true);
    expect(handoff.starts('did:privy:a', 'send')).toBe(true);
    expect(handoff.starts('did:privy:b', 'send')).toBe(false);
    expect(handoff.starts('did:privy:a', 'swap')).toBe(false);
    handoff.clear('did:privy:a', 'send');
    expect(handoff.starts('did:privy:a', 'send')).toBe(false);
  });

  it('lets a start go stale after a minute, while the words still fill the form', () => {
    let clock = 1_000_000;
    const handoff = createCommandHandoff('did:privy:a', () => clock);
    handoff.put('swap', 'swap 0.003 sol to usdc', true);
    clock += START_FRESH_MS - 1;
    expect(handoff.starts('did:privy:a', 'swap')).toBe(true);
    clock += 1;
    expect(handoff.starts('did:privy:a', 'swap')).toBe(false);
    expect(handoff.peek('did:privy:a', 'swap')).toBe('swap 0.003 sol to usdc');
  });
});

describe('the screens, read as source', () => {
  it('opens the allowance sheet from Ask, and offers the main wallet beside it', () => {
    const action = read('../ask-action.tsx');
    expect(action).toContain('opensItself');
    expect(action).toContain('requestId={null}');
    expect(action).toContain("send('payMain')");
    const outcome = read('../ask-outcome.tsx');
    expect(outcome).toContain('handOff(true)');
    expect(outcome).not.toContain('useInSend');
  });

  it('takes heard words the same way as typed ones, and voice approves nothing', () => {
    const heard = read('../../voice/heard-command.tsx');
    expect(heard).toContain('<AskHeard {...place} said={answer.transcript} />');
    expect(heard).toContain("!answer.withheld && answer.transcript !== ''");
    const ask = read('../ask-heard.tsx');
    expect(ask).toContain('<AskOutcome');
    expect(heard + ask).not.toMatch(/onApprove|handoff\.put|signCheckedTransaction/);
  });

  it('opens the sheet once on its own, and never signs without the Approve tap', () => {
    const live = read('../../allowance/spend/offer-live.tsx');
    expect(live).toContain('opened.current = true');
    expect(live).toContain("model.kind === 'button' && !model.opening ? model.onOpen : null");
    expect(live).not.toMatch(/opensItself[^\n]*onApprove/);
    expect(live).toContain('from="allowance"');
  });

  it('says on every approval sheet which money it spends', () => {
    expect(read('../../send/send-approval.tsx')).toContain('from="main"');
    expect(read('../../swap/swap-sheet.tsx')).toContain('from="main"');
    const sheet = read('../../approval/approval-sheet.tsx');
    expect(sheet).toContain("t(props.from === 'main' ? 'fromMain' : 'fromAllowance')");
    expect(sheet).toContain("t(from === 'main' ? 'approve' : 'approveAllowance')");
  });

  it('puts the allowance above the main button on Send and Swap', () => {
    const send = read('../../send/send-form.tsx');
    expect(send.indexOf('props.allowance?.(')).toBeLessThan(send.indexOf('<MainSubmit'));
    const swap = read('../../swap/swap-form.tsx');
    expect(swap.indexOf('allowance?.(draft.choice)')).toBeLessThan(
      swap.indexOf("t(main === 'lead'"),
    );
  });

  it('starts a handed main-wallet payment once, through the form button path', () => {
    const send = read('../../send/send-section.tsx');
    expect(send).toContain('handledRef.current = true');
    expect(send).toContain('if (!fill.start) return;');
    const swap = read('../../swap/swap-section.tsx');
    expect(swap).toContain('done.current = true');
    expect(swap).toContain('!handed.start || handed.choice === null');
  });
});

describe('the words', () => {
  const en = JSON.parse(read('../../../../messages/en.json')) as Record<
    string,
    Record<string, unknown>
  >;
  const hi = JSON.parse(read('../../../../messages/hi.json')) as typeof en;

  it('names the money on each button, in English and Hindi', () => {
    for (const m of [en, hi]) {
      expect(m.Send?.payMain).toBeTruthy();
      expect(m.Swap?.swapMain).toBeTruthy();
      expect(m.Approval?.fromMain).toBeTruthy();
      expect(m.Approval?.fromAllowance).toBeTruthy();
      expect(m.Approval?.approveAllowance).toBeTruthy();
    }
    expect(en.Send?.payMain).toBe('Pay from my main wallet');
    const spend = (m: typeof en) => (m.Allowance as { spend: Record<string, string> }).spend;
    expect(spend(en).paused).toContain('paused');
    expect(spend(hi).paused).toBeTruthy();
    expect(en.Approval?.approveAllowance).toBe('Approve');
    expect(JSON.stringify([en.Ask, hi.Ask, en.Approval, hi.Approval])).not.toContain('—');
  });
});
