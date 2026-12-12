import { formatTokenAmount } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { CHANGED_HOLD_MS, MAX_POLLS, POLL_INTERVAL_MS } from '@/features/send/send-state';
import { ALLOWANCE_TOKENS } from '../constants';
import { EXIT_NETWORK_FEE, JOURNAL_WAIT_MS } from '../gate/constants';
import { RECHECK_SLOTS, STALE_LEAD_MS } from '../exit/exit-state';
import { wantsRetry } from '../exit/exit-lines';
import {
  activeOf,
  CONFIG,
  followed,
  keysOf,
  permitOf,
  ready,
  releaseRole,
  saved,
  SLOW_WALLET_MS,
  world,
} from './exit-harness';
import { addressOf } from './helpers';

/**
 * Each test drives the machine and asserts what a person would see or which
 * dependency was called.
 */

describe('exit machine', () => {
  it('asks for the passkey before the device key delete starts', async () => {
    const made = world({ holdDelete: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    expect(made.calls.order).toEqual(['sign']);
    expect(made.calls.submit).toBe(0);
    await made.deleteStarted;
    expect(made.calls.order[0]).toBe('sign');
    expect(made.calls.order).toContain('delete-started');
    expect(made.calls.order.indexOf('delete-started')).toBeGreaterThan(0);
    expect(made.calls.delete).toBe(0);
    expect(made.calls.submit).toBe(2);
    made.releaseDelete();
    await made.machine.settled();
    expect(made.calls.submit).toBe(2);
    expect(made.calls.sign).toBe(1);
    expect(made.calls.delete).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('does not delete the key for a move home or for a role this browser never held', async () => {
    const home = world();
    await ready(home, 'home');
    home.machine.confirm();
    await home.machine.settled();
    expect(home.calls.delete).toBe(0);
    expect(home.calls.order).not.toContain('delete-started');
    expect(home.calls.sign).toBe(1);
    const stranger = world({ device: addressOf(9) });
    await ready(stranger);
    stranger.machine.confirm();
    await stranger.machine.settled();
    expect(stranger.calls.order).not.toContain('delete-started');
    expect(stranger.calls.submit).toBe(1);
  });

  it('deletes nothing and says nothing about the key when the passkey is dismissed', async () => {
    const made = world({ signFailure: 'cancelled', deleteThrows: true });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.order).toEqual(['sign']);
    expect(made.calls.delete).toBe(0);
    expect(made.calls.submit).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('dismissed');
  });

  it('does not use the dismissed sentence when the passkey check failed', async () => {
    const made = world({ signFailure: 'mfa_failed' });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('mfa');
    expect(keysOf(made.machine.screen())).not.toContain('dismissed');
  });

  it('draws the screen from a fresh scan after a stop lands', async () => {
    const made = world({ recall: () => Promise.resolve(true) });
    await ready(made);
    const before = made.calls.discover;
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.discover).toBeGreaterThan(before);
    expect(activeOf(made.machine.screen()).heading).toBe('aiOn');
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
  });

  it('says how many permissions a partial stop removed and still offers stop', async () => {
    const made = world({ removed: [1, 2], remaining: [3], continues: true });
    await ready(made, 'both');
    made.machine.confirm();
    await made.machine.settled();
    const screen = made.machine.screen();
    expect(screen.kind === 'shown' && screen.statuses).toContainEqual({
      key: 'partial',
      done: 2,
      total: 3,
    });
    const block = activeOf(screen);
    expect(block.primary === 'stop' || block.secondary === 'stop').toBe(true);
    expect(made.calls.home).toBe(0);
  });

  it('does not say the AI is off until the blockhash lifetime has passed', async () => {
    const made = world();
    await ready(made);
    made.flags.roles = false;
    made.flags.spend = false;
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toEqual(expect.arrayContaining(['recheck']));
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
    made.time.advance(120_000);
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
    made.flags.height = 1000n + RECHECK_SLOTS + 1n;
    made.time.advance(POLL_INTERVAL_MS);
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('doneStop');
  });

  it('does not ask for the home permit until the stop is final', async () => {
    const made = world({ continues: true, sheet: 'stop', holdFollow: true });
    await ready(made, 'both');
    const opened = made.machine.screen();
    if (opened.kind !== 'shown') throw new Error(opened.kind);
    expect(opened.sheet?.happens).toBe('stop');
    made.machine.confirm();
    await made.machine.settled('follow');
    expect(made.calls.home).toBe(0);
    made.flags.roles = false;
    made.releaseFollow(followed('final'));
    await made.machine.settled();
    expect(made.calls.home).toBe(1);
  });

  it('does not send a landed failure or a never-landed transaction again', async () => {
    for (const verdict of ['landed_failed', 'never'] as const) {
      const made = world({
        verdict,
        journal: () => Promise.resolve({ status: 'ok', entries: [saved()] }),
      });
      await ready(made);
      made.machine.confirm();
      await made.machine.settled();
      expect(keysOf(made.machine.screen())).toContain(
        verdict === 'never' ? 'failedNothing' : 'failedFee',
      );
      expect(keysOf(made.machine.screen())).not.toContain('closeFailed');
      made.machine.resend();
      expect(made.calls.resend).toBe(0);
      const stops = made.calls.stop;
      made.machine.begin(CONFIG, 'stop');
      await made.machine.settled();
      expect(made.calls.stop).toBe(stops + 1);
    }
  });

  it('replaces a stale permit and holds the button when the amounts change', async () => {
    const made = world({ staleIn: 5_000 });
    await ready(made);
    const first = made.machine.screen();
    if (first.kind !== 'shown' || first.sheet === null) throw new Error('sheet');
    made.flags.fee = 9_000n;
    made.time.advance(5_000 - STALE_LEAD_MS);
    await made.machine.settled();
    const next = made.machine.screen();
    if (next.kind !== 'shown' || next.sheet === null) throw new Error('next');
    expect(next.sheet.fee).not.toBe(first.sheet.fee);
    expect(next.sheet.held).toBe(true);
    made.machine.confirm();
    expect(made.calls.sign).toBe(0);
    made.time.advance(CHANGED_HOLD_MS);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(1);
  });

  it('drops a permit when the wallet or the user changes', async () => {
    const made = world({ holdGate: true, discover: 'empty' });
    made.machine.start();
    await made.machine.settled();
    made.machine.begin(CONFIG, 'stop');
    made.machine.forget();
    made.releaseGate({ ok: true, permit: permitOf(made.flags, 0, 'stop') });
    await made.machine.settled();
    expect(made.machine.screen().kind).toBe('blank');
  });

  it('a second tap does not start a second exit', async () => {
    const made = world({ holdFollow: true });
    await ready(made);
    expect(made.calls.stop).toBe(1);
    made.machine.begin(CONFIG, 'stop');
    expect(made.calls.stop).toBe(1);
    made.machine.confirm();
    made.machine.confirm();
    await made.machine.settled('follow');
    expect(made.calls.sign).toBe(1);
  });

  it('makes stop the main button when moving money is refused, and not when Solana is out of reach', async () => {
    const refused = world({ refusal: 'unexpected_tokens' });
    await ready(refused, 'both');
    expect(keysOf(refused.machine.screen())).toContain('wouldFail');
    expect(activeOf(refused.machine.screen()).primary).toBe('stop');
    const offline = world({ refusal: 'chain_unavailable' });
    await ready(offline, 'both');
    expect(keysOf(offline.machine.screen())).toContain('chain');
    expect(activeOf(offline.machine.screen()).primary).toBe('both');
    const ours = world({ refusal: 'too_large' });
    await ready(ours, 'both');
    const screen = ours.machine.screen();
    expect(screen.kind === 'shown' && screen.statuses).toContainEqual({
      key: 'ourFault',
      code: 'too_large',
    });
    expect(activeOf(screen).primary).toBe('stop');
  });

  it('scans again without an error when there is nothing to do', async () => {
    const made = world({ refusal: 'nothing_to_do' });
    await ready(made, 'home');
    expect(keysOf(made.machine.screen())).not.toContain('wouldFail');
    expect(keysOf(made.machine.screen())).not.toContain('ourFault');
    expect(activeOf(made.machine.screen()).primary).toBe('both');
  });

  it('reads afresh every time the gate asks, and skips balances when no account is ours', async () => {
    const fresh = world({ reads: 2 });
    fresh.machine.start();
    await fresh.machine.settled();
    const before = fresh.calls.discover;
    fresh.machine.begin(CONFIG, 'stop');
    await fresh.machine.settled();
    expect(fresh.calls.discover - before).toBe(2);
    const empty = world({ discover: 'empty' });
    empty.machine.start();
    await empty.machine.settled();
    expect(empty.calls.balance).toBe(0);
    expect(empty.machine.screen().kind).toBe('blank');
  });

  it('keeps working when the journal throws and the switch is off', async () => {
    const made = world({
      journal: () => Promise.reject(new Error('idb')),
      enabled: false,
      journaled: false,
      accepted: false,
    });
    await ready(made);
    expect(activeOf(made.machine.screen()).primary).toBe('both');
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(1);
    expect(made.calls.submit).toBe(2);
    expect(made.calls.follow).toBe(2);
  });

  it('does not let a hung journal hide the accounts', async () => {
    const made = world({
      journal: () => new Promise(() => undefined),
      recall: () => Promise.resolve(true),
    });
    made.machine.start();
    await made.machine.settled('memory');
    expect(activeOf(made.machine.screen()).heading).toBe('permission');
    const done = made.machine.settled();
    made.time.advance(JOURNAL_WAIT_MS);
    await done;
    expect(activeOf(made.machine.screen()).heading).toBe('aiOn');
  });

  it('shows a quiet line while scanning when this browser remembers an allowance', async () => {
    const made = world({ discover: 'hang', recall: () => Promise.resolve(true) });
    made.machine.start();
    await made.machine.settled('scan');
    expect(made.machine.screen().kind).toBe('looking');
  });

  it('retries a quiet failed scan when the page is focused', async () => {
    const made = world({ discover: 'throw' });
    made.machine.start();
    await made.machine.settled();
    expect(made.machine.screen()).toEqual({ kind: 'blank', retryOnFocus: true });
    made.flags.discover = 'empty';
    made.machine.focus();
    await made.machine.settled();
    expect(made.calls.discover).toBe(2);
  });

  it('asks the gate again when a switch changes, before confirm', async () => {
    const made = world();
    await ready(made, 'home');
    expect(made.calls.home).toBe(1);
    made.machine.choose({ unwrapSol: false, closeTokenAccounts: true });
    await made.machine.settled();
    expect(made.calls.home).toBe(2);
    expect(made.calls.sign).toBe(0);
  });

  it('stops polling after three minutes and offers the same bytes again', async () => {
    const made = world({ verdict: 'undecided' });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('unknown');
    for (let step = 0; step < MAX_POLLS; step += 1) {
      if (keysOf(made.machine.screen()).includes('unknown')) break;
      made.time.advance(POLL_INTERVAL_MS);
      await made.machine.settled();
    }
    const screen = made.machine.screen();
    expect(keysOf(screen)).toContain('unknownStop');
    expect(keysOf(screen)).not.toContain('unknown');
    if (screen.kind !== 'shown') throw new Error(screen.kind);
    expect(screen.resume).toBe(true);
    made.machine.resend();
    await made.machine.settled();
    expect(made.calls.resend).toBe(1);
  });

  it('leaves the sheet without signing when the user cancels', async () => {
    const made = world();
    await ready(made);
    const open = made.machine.screen();
    if (open.kind !== 'shown') throw new Error(open.kind);
    expect(open.sheet).not.toBeNull();
    made.machine.back();
    const closed = made.machine.screen();
    if (closed.kind !== 'shown') throw new Error(closed.kind);
    expect(closed.sheet).toBeNull();
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(0);
  });

  it('still signs and submits when the delete throws, and says so after the exit lands', async () => {
    const made = world({ deleteThrows: true });
    await ready(made);
    releaseRole(made);
    for (let time = 1; time <= 3; time += 1) {
      if (time > 1) {
        made.machine.begin(CONFIG, 'stop');
        await made.machine.settled();
      }
      made.machine.confirm();
      await made.machine.settled();
      expect(made.calls.sign).toBe(time);
      expect(made.calls.submit).toBe(time * 2);
    }
    expect(made.calls.order.filter((step) => step === 'delete-started')).toHaveLength(3);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    made.flags.deleteThrows = false;
    made.machine.removeKey();
    await made.machine.settled();
    expect(made.calls.delete).toBe(1);
    expect(made.calls.sign).toBe(3);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('still signs when the delete is still going after two seconds', async () => {
    const made = world({ holdDelete: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    expect(made.calls.order).toEqual(['sign']);
    expect(made.calls.submit).toBe(0);
    await made.deleteStarted;
    expect(made.calls.delete).toBe(0);
    expect(made.calls.submit).toBe(2);
    made.time.advance(JOURNAL_WAIT_MS);
    await made.machine.settled();
    expect(made.calls.sign).toBe(1);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
  });

  it('puts the sheet back when the exit changes after the passkey', async () => {
    const made = world({ changeOnSign: true });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.submit).toBe(0);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.held).toBe(true);
    expect(screen.sheet.changed).toBe(true);
    made.machine.confirm();
    expect(made.calls.sign).toBe(1);
  });

  it('puts the sheet back when the gate refuses after the passkey', async () => {
    const made = world({ refuseOnSign: 'unexpected_tokens' });
    await ready(made, 'both');
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.submit).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('wouldFail');
    expect(activeOf(made.machine.screen()).primary).toBe('stop');
  });

  it('submits the permit handed over after the passkey, not the one the sheet showed', async () => {
    const made = world();
    await ready(made);
    const shown = made.calls.permits[0];
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.handed).not.toBe(shown);
    expect(made.calls.submitted[0]).toBe(made.calls.handed);
    expect(made.calls.submitted[0]).not.toBe(shown);
  });

  it('still stops when the balance read fails, and passes null balances', async () => {
    const made = world({ balancesFail: true });
    await ready(made);
    expect(made.calls.facts).not.toBeNull();
    expect(made.calls.facts?.balances).toBeNull();
    expect(made.calls.stop).toBeGreaterThan(0);
    expect(keysOf(made.machine.screen())).not.toContain('chain');
  });

  it('shows a stop that continues as the stop alone, and says another step follows', async () => {
    const made = world({ continues: true, sheet: 'stop' });
    await ready(made, 'both');
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.happens).toBe('stop');
    expect(screen.sheet.continues).toBe(true);
  });

  it('follows an exit that was already sent and does not send it again', async () => {
    const made = world({
      submitCode: 'already_sent',
      journal: () => Promise.resolve({ status: 'ok', entries: [saved()] }),
    });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.submit).toBe(1);
    expect(made.calls.follow).toBe(1);
    expect(made.calls.resend).toBe(0);
  });

  it('does not send again when an already-sent exit is missing from the journal', async () => {
    const made = world({ submitCode: 'already_sent' });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.follow).toBe(0);
    expect(made.calls.submit).toBe(1);
    const screen = made.machine.screen();
    expect(screen.kind === 'shown' && screen.statuses).toContainEqual({
      key: 'submit',
      code: 'already_sent',
    });
    if (screen.kind === 'shown') expect(wantsRetry(screen.statuses)).toBe(false);
    const signs = made.calls.sign;
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(signs);
    expect(made.calls.submit).toBe(1);
  });

  it('says the phone could not record the step when the journal fails, and can be tried again', async () => {
    const made = world({ submitCode: 'journal_failed' });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.follow).toBe(0);
    expect(made.calls.submit).toBe(1);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown') throw new Error(screen.kind);
    expect(screen.statuses).toContainEqual({ key: 'submit', code: 'journal_failed' });
    expect(screen.actionsEnabled).toBe(true);
    expect(wantsRetry(screen.statuses)).toBe(true);
  });

  it('offers the next try with closing off when closing token accounts failed on chain', async () => {
    const made = world({ verdict: 'landed_failed', closed: true, sheet: 'move_home' });
    await ready(made, 'home');
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('closeFailed');
    expect(keysOf(made.machine.screen())).not.toContain('failedFee');
    made.machine.begin(CONFIG, 'home');
    await made.machine.settled();
    expect(made.calls.choices.at(-1)?.closeTokenAccounts).toBe(false);
  });

  it('does not offer confirm when the wallet cannot cover the fee', async () => {
    const made = world({ walletSol: 1n });
    await ready(made);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.feeShort).toBe(true);
    expect(screen.sheet.offerConfirm).toBe(false);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(0);
  });

  it('asks the gate again instead of confirming a permit that is already stale', async () => {
    const made = world({ staleIn: 0 });
    await ready(made);
    const stops = made.calls.stop;
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sign).toBe(0);
    expect(made.calls.stop).toBeGreaterThan(stops);
  });

  it('calls an unremembered role a permission on the wallet', async () => {
    const made = world({
      roleAll: true,
      recall: () => Promise.resolve(false),
      started: [CONFIG],
    });
    made.machine.start();
    await made.machine.settled();
    const block = activeOf(made.machine.screen());
    expect(block.heading).toBe('permission');
    expect(block.capabilities).toEqual([{ kind: 'all' }]);
    expect(block.primary).toBe('both');
  });

  it('names an account this phone did not set up and still offers stop', async () => {
    const made = world({ roleAll: true, recall: () => Promise.resolve(false) });
    made.machine.start();
    await made.machine.settled();
    const block = activeOf(made.machine.screen());
    expect(block.heading).toBe('notMade');
    expect(block.capabilities).toEqual([{ kind: 'all' }]);
    expect(block.primary).toBe('both');
    expect(block.secondary).toBe('stop');
  });

  it('stops first when both closed allowance token accounts and then failed on chain', async () => {
    const made = world({ verdict: 'landed_failed', closed: true, sheet: 'stop_and_home' });
    await ready(made, 'both');
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('closeFailed');
    expect(activeOf(made.machine.screen()).primary).toBe('stop');
    made.machine.begin(CONFIG, 'both');
    await made.machine.settled();
    expect(made.calls.choices.at(-1)?.closeTokenAccounts).toBe(false);
  });

  it('follows a journal row that landed while the tab was closed, then clears it', async () => {
    const made = world({ entries: [saved()] });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.follow).toBe(1);
    expect(made.flags.entries).toHaveLength(0);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown') throw new Error(screen.kind);
    expect(screen.unfinished).toEqual([]);
  });

  it('follows an open journal row when check again is pressed', async () => {
    const made = world();
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.follow).toBe(0);
    made.flags.entries.push(saved());
    made.machine.retry();
    await made.machine.settled();
    expect(made.calls.follow).toBe(1);
    expect(made.flags.entries).toHaveLength(0);
  });

  it('says a little SOL is needed when simulation fails because the wallet is short', async () => {
    const short = world({ refusal: 'simulation_failed', mainLamports: EXIT_NETWORK_FEE - 1n });
    await ready(short);
    expect(keysOf(short.machine.screen())).toContain('feeShort');
    expect(keysOf(short.machine.screen())).not.toContain('wouldFail');
    const covered = world({ refusal: 'simulation_failed', mainLamports: EXIT_NETWORK_FEE });
    await ready(covered);
    expect(keysOf(covered.machine.screen())).toContain('wouldFail');
    expect(keysOf(covered.machine.screen())).not.toContain('feeShort');
  });

  it('does not say the AI is off when the recheck cannot read the account', async () => {
    const made = world();
    await ready(made);
    made.flags.roles = false;
    made.flags.spend = false;
    made.machine.confirm();
    await made.machine.settled();
    made.flags.discover = 'throw';
    made.flags.height = 1000n + RECHECK_SLOTS + 1n;
    made.time.advance(POLL_INTERVAL_MS);
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('couldNotCheck');
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
  });

  it('keeps the money sentence when bringing money home was not confirmed', async () => {
    const made = world({ verdict: 'unconfirmable', sheet: 'move_home' });
    await ready(made, 'home');
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('unknown');
    expect(keysOf(made.machine.screen())).not.toContain('unknownStop');
  });

  it('does not say the key remains when the exit itself did not land', async () => {
    const made = world({ deleteThrows: true, verdict: 'landed_failed' });
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.submit).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('leaves confirm usable during a quiet refresh that takes seven seconds', async () => {
    const made = world();
    await ready(made);
    made.flags.holdGate = true;
    made.machine.choose({ unwrapSol: true, closeTokenAccounts: false });
    made.time.advance(7_000);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.refreshing).toBe(true);
    expect(screen.sheet.offerConfirm).toBe(true);
    expect(screen.sheet.held).toBe(false);
    made.machine.confirm();
    expect(made.calls.sign).toBe(1);
  });

  it('shows what the fee float holds, from the chain, on the stop sheet', async () => {
    const sol = ALLOWANCE_TOKENS.find((token) => token.symbol === 'SOL');
    if (sol === undefined) throw new Error('sol');
    const made = world({ floatLamports: 50_000n });
    await ready(made);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.floatStays).toBe(true);
    expect(screen.sheet.floatAmount).toBe(
      formatTokenAmount({ mint: sol.mint, baseUnits: 50_000n }),
    );
    const home = world({ floatLamports: 50_000n });
    await ready(home, 'home');
    const moved = home.machine.screen();
    if (moved.kind !== 'shown' || moved.sheet === null) throw new Error('home');
    expect(moved.sheet.floatStays).toBe(false);
    expect(moved.sheet.floatAmount).toBeNull();
  });

  it('submits the stop when the device key never loads, and does not call that news while the role is live', async () => {
    const made = world();
    await ready(made);
    made.flags.hangNextAddress = true;
    made.machine.confirm();
    made.time.advance(JOURNAL_WAIT_MS);
    await made.machine.settled();
    expect(made.calls.submit).toBe(1);
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.handed).not.toBeNull();
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('does not show the off heading when a recheck cannot read the account', async () => {
    const made = world();
    await ready(made);
    made.flags.roles = false;
    made.machine.confirm();
    await made.machine.settled();
    expect(activeOf(made.machine.screen()).heading).toBe('checking');
    made.flags.discover = 'throw';
    made.flags.height = 1000n + RECHECK_SLOTS + 1n;
    made.time.advance(POLL_INTERVAL_MS);
    await made.machine.settled();
    expect(activeOf(made.machine.screen()).heading).toBe('checking');
    expect(keysOf(made.machine.screen())).toContain('couldNotCheck');
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
  });

  it('does not say the key stayed after a stop that left a permission', async () => {
    const made = world({ deleteThrows: true, removed: [1], remaining: [2], continues: true });
    await ready(made, 'both');
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('partial');
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('keeps a failed delete when another exit begins', async () => {
    const made = world({ deleteThrows: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    made.flags.deleteThrows = false;
    made.machine.begin(CONFIG, 'home');
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    made.machine.removeKey();
    await made.machine.settled();
    expect(made.calls.delete).toBe(1);
  });

  it('begins a stop while an old move home is still being followed', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'move_home', signature: 'sig-home' }],
      holdFollow: true,
    });
    made.machine.start();
    await made.machine.settled('follow');
    expect(made.calls.follow).toBe(1);
    const during = made.machine.screen();
    if (during.kind !== 'shown') throw new Error(during.kind);
    expect(during.actionsEnabled).toBe(true);
    made.machine.begin(CONFIG, 'stop');
    await made.machine.settled('follow');
    expect(made.calls.stop).toBe(1);
    const next = made.machine.screen();
    if (next.kind !== 'shown' || next.sheet === null) throw new Error('no sheet');
    made.releaseFollow(followed('final'));
    await made.machine.settled();
    const after = made.machine.screen();
    if (after.kind !== 'shown' || after.sheet === null) throw new Error('clobbered');
  });

  it('does not let a slow fee read overwrite a newer state', async () => {
    const made = world({ refusal: 'simulation_failed', mainLamports: 0n, slowWallet: true });
    made.machine.start();
    await made.machine.settled();
    const pending = made.walletRead;
    if (pending === null) throw new Error('missing read');
    made.machine.begin(CONFIG, 'stop');
    await pending;
    made.machine.forget();
    made.time.advance(SLOW_WALLET_MS);
    await made.machine.settled();
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('feeShort');
    expect(activeOf(made.machine.screen()).heading).toBe('aiOn');
  });

  it('keeps the key when the sweep fails, and a retry brings the fee money home', async () => {
    const made = world({ sweepFails: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(1);
    const screen = made.machine.screen();
    if (screen.kind !== 'shown') throw new Error(screen.kind);
    const stayed = screen.statuses.find((status) => status.key === 'floatStayed');
    if (stayed === undefined || stayed.amount === null) {
      throw new Error('amount');
    }
    expect(stayed.amount.length).toBeGreaterThan(0);
    made.flags.sweepFails = false;
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(2);
    expect(made.calls.delete).toBe(1);
    expect(made.calls.sign).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('keeps the key notice while the money comes home after a stop', async () => {
    const made = world({ deleteThrows: true, continues: true, sheet: 'stop' });
    await ready(made, 'both');
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    const screen = made.machine.screen();
    if (screen.kind !== 'shown' || screen.sheet === null) throw new Error('sheet');
    expect(screen.sheet.happens).toBe('home');
  });

  it('refuses to sweep or delete while the key still holds a live role', async () => {
    const quiet = world({ deviceUnreadable: true });
    quiet.machine.start();
    await quiet.machine.settled();
    expect(keysOf(quiet.machine.screen()), 'unknown address').not.toContain('keyMayRemain');
    const named = world();
    named.machine.start();
    await named.machine.settled();
    named.flags.deviceUnreadable = true;
    named.machine.retry();
    await named.machine.settled();
    expect(keysOf(named.machine.screen()), 'known address').not.toContain('keyMayRemain');
    const made = world();
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('deletes the key without a transfer when the device balance is already zero', async () => {
    const made = world({ floatLamports: 0n });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('keeps the key when the float cannot cover the fee', async () => {
    const made = world({ floatLamports: 1_000n });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
  });
});
