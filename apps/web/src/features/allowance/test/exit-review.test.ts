import { describe, expect, it } from 'vitest';
import { MAX_POLLS, POLL_INTERVAL_MS } from '@/features/send/send-state';
import { JOURNAL_WAIT_MS } from '../gate/constants';
import { RECHECK_SLOTS } from '../exit/exit-clock';
import { solAmount } from '../exit/sheet-lines';
import type { ExitScreen } from '../exit/exit-view';
import { rescanLanding } from '../setup/landing-view';
import {
  CONFIG,
  activeOf,
  followed,
  keysOf,
  permitOf,
  ready,
  releaseRole,
  saved,
  world,
} from './exit-harness';
import { addressOf } from './helpers';

/**
 * The review's cases. Each one calls the machine. A guard that is removed
 * changes what the machine does, which is what these assertions read.
 */

const roleGone = { roles: false, ownRole: false, roleAll: false };

function shown(screen: ExitScreen): Extract<ExitScreen, { kind: 'shown' }> {
  if (screen.kind !== 'shown') throw new Error(screen.kind);
  return screen;
}

function stayedAmount(screen: ExitScreen): string | null {
  const status = shown(screen).statuses.find((item) => item.key === 'floatStayed');
  if (status === undefined) throw new Error('no float');
  return status.amount;
}

/** Lets the held sweep reach the chain, and any second tap that got through. */
async function turn(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A stop whose sweep is held after it was sent, before its follow answers. */
async function swept(patch: Parameters<typeof world>[0] = {}) {
  const made = world({ holdSweepFollow: true, ...patch });
  await ready(made);
  releaseRole(made);
  made.machine.confirm();
  await made.machine.settled('follow');
  await turn();
  return made;
}

describe('the fee float after a stop', () => {
  it('does not sweep when the scan after the stop did not finish', async () => {
    const made = world({ ...roleGone });
    await ready(made);
    made.flags.discover = 'throw';
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(stayedAmount(made.machine.screen())?.length).toBeGreaterThan(0);
  });

  it('does not say the key may remain while the scan has failed', async () => {
    const made = world({ discover: 'throw', deviceUnreadable: true, ...roleGone });
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
    expect(made.calls.delete).toBe(0);
  });

  it('sweeps and deletes once no live role holds the key', async () => {
    const made = world();
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(1);
    const keys = keysOf(made.machine.screen());
    expect(keys).not.toContain('keyMayRemain');
    expect(keys).not.toContain('keyNotRemoved');
    expect(keys).not.toContain('floatStayed');
  });

  it('does not treat a slow balance read as a missing key', async () => {
    const made = world({ ...roleGone, floatDelayMs: JOURNAL_WAIT_MS + 5_000 });
    made.machine.start();
    await made.machine.settled('memory');
    made.time.advance(JOURNAL_WAIT_MS);
    await turn();
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
    made.time.advance(5_000);
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
    expect(made.calls.delete).toBe(0);
  });

  it('keeps the fee notice when another exit begins after a sweep fails', async () => {
    const made = world({ sweepFails: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
    made.machine.begin(CONFIG, 'home');
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
    expect(made.calls.delete).toBe(0);
  });

  it('hides the key notice once a new setup holds the key again', async () => {
    const made = world({ deleteThrows: true, floatLamports: 0n, finalizedSlot: 500n });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    made.flags.roles = true;
    made.flags.ownRole = true;
    made.machine.retry();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('clears the key notice once the delete succeeds', async () => {
    const made = world({ deleteThrows: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    made.flags.deleteThrows = false;
    made.machine.removeKey();
    await made.machine.settled();
    expect(made.calls.delete).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
  });

  it('clears the key notice when the store says the key is absent, and deletes nothing', async () => {
    const made = world({ deviceUnreadable: true, ...roleGone });
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyMayRemain');
    made.flags.deviceUnreadable = false;
    made.flags.device = null;
    made.machine.removeKey();
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
  });

  it('brings the fee money home when a stop is resumed after a reload', async () => {
    const made = world({ entries: [saved()], ...roleGone });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(1);
  });

  it('shows the fee money that stayed when a sweep is resumed and fails', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-sweep' }],
      sweepVerdict: 'landed_failed',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
    expect(stayedAmount(made.machine.screen())?.length).toBeGreaterThan(0);
    const keys = keysOf(made.machine.screen());
    expect(keys).not.toContain('failedFee');
    expect(keys).not.toContain('failedNothing');
    expect(keys).not.toContain('sweepUnknown');
  });

  it('says a resumed sweep that cannot be confirmed is still unknown', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-sweep' }],
      sweepVerdict: 'unconfirmable',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    const keys = keysOf(made.machine.screen());
    expect(keys).toContain('sweepUnknown');
    expect(keys).not.toContain('floatStayed');
    expect(keys).not.toContain('unknown');
    expect(made.calls.delete).toBe(0);
  });

  it('says a resumed sweep that never settles is still unknown', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-sweep' }],
      sweepVerdict: 'undecided',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    for (let step = 0; step < MAX_POLLS; step += 1) {
      if (keysOf(made.machine.screen()).includes('sweepUnknown')) break;
      made.time.advance(POLL_INTERVAL_MS);
      await made.machine.settled();
    }
    const keys = keysOf(made.machine.screen());
    expect(keys).toContain('sweepUnknown');
    expect(keys).not.toContain('floatStayed');
    expect(keys).not.toContain('unknown');
    expect(made.calls.delete).toBe(0);
  });

  it('does not start a second sweep from a double tap', async () => {
    const made = world({ sweepFails: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    made.flags.sweepFails = false;
    made.flags.holdSweep = true;
    made.machine.bringFloat();
    made.machine.bringFloat();
    await turn();
    expect(made.calls.sweep).toBe(2);
    made.releaseSweep();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(2);
    expect(made.calls.delete).toBe(1);
  });

  it('does not start a second sweep while the automatic one is in flight', async () => {
    const made = world({ holdGate: false, holdSweep: false });
    await ready(made);
    made.flags.holdGate = true;
    made.flags.holdSweep = true;
    made.machine.confirm();
    await turn();
    expect(made.calls.stop).toBe(2);
    expect(made.calls.submit).toBe(0);
    const permit = permitOf(made.flags, made.time.now(), 'stop');
    releaseRole(made);
    made.flags.deviceUnreadable = true;
    made.releaseGate({ ok: true, permit });
    await turn();
    expect(made.calls.sweep).toBe(1);
    made.machine.removeKey();
    await turn();
    expect(made.calls.sweep).toBe(1);
    made.releaseSweep();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(1);
  });

  it('keeps the key when the balance read throws, and names no amount', async () => {
    const made = world({ floatThrows: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(stayedAmount(made.machine.screen())).toBeNull();
  });

  it('keeps the key when the balance was read from before the stop', async () => {
    const made = world({ floatLamports: 0n, balanceSlot: 1n });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(stayedAmount(made.machine.screen())).toBeNull();
  });

  it('keeps the key for every sweep that is not final', async () => {
    const stayed = ['landed_failed', 'never'] as const;
    for (const sweepVerdict of stayed) {
      const made = world({ sweepVerdict });
      await ready(made);
      releaseRole(made);
      made.machine.confirm();
      await made.machine.settled();
      expect(made.calls.delete, sweepVerdict).toBe(0);
      expect(stayedAmount(made.machine.screen()), sweepVerdict).not.toBeNull();
      expect(keysOf(made.machine.screen()), sweepVerdict).not.toContain('sweepUnknown');
    }
    const unknown = ['unconfirmable', 'undecided'] as const;
    for (const sweepVerdict of unknown) {
      const made = world({
        sweepVerdict,
        sweepPollMs: sweepVerdict === 'undecided' ? 0 : null,
      });
      await ready(made);
      releaseRole(made);
      made.machine.confirm();
      await made.machine.settled();
      expect(made.calls.delete, sweepVerdict).toBe(0);
      expect(keysOf(made.machine.screen()), sweepVerdict).toContain('sweepUnknown');
      expect(keysOf(made.machine.screen()), sweepVerdict).not.toContain('floatStayed');
    }
  });

  it('says we cannot tell yet when following a sent sweep throws', async () => {
    const made = world({ sweepFollowThrows: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('sweepUnknown');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('keeps the fee notice when a retry cannot read the store, and deletes nothing', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-retry' }],
      sweepVerdict: 'landed_failed',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
    // The scan's load still finds the key. The sweep's own load is the one that fails.
    made.flags.deviceReadsLeft = 1;
    made.machine.bringFloat();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
  });

  it('keeps the key notice when a retry still cannot read the store', async () => {
    const made = world({ deviceUnreadable: true, ...roleGone });
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyMayRemain');
    made.machine.removeKey();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyMayRemain');
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
  });
});

function stopLine(screen: ExitScreen): string {
  const sheet = shown(screen).sheet;
  if (sheet === null) throw new Error('no sheet');
  return sheet.stopLine;
}

describe('a tap scans before it sweeps', () => {
  it('refuses a sweep when another scan overtakes the tap, and deletes nothing', async () => {
    const made = world({ sweepFails: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(0);
    made.flags.roles = true;
    made.flags.ownRole = true;
    made.flags.sweepFails = false;
    made.flags.holdDiscover = true;
    made.machine.bringFloat();
    made.machine.retry();
    made.releaseDiscover();
    await made.machine.settled('scan');
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(0);
  });

  it('refuses when a fresh scan shows the key holds a role again, and sweeps once that role is gone', async () => {
    const made = world({ sweepFails: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(keysOf(made.machine.screen())).toContain('floatStayed');
    made.flags.ownRole = true;
    made.flags.roles = true;
    made.flags.sweepFails = false;
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(0);
    releaseRole(made);
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(2);
  });

  it('does not sweep or delete while an account in the scan cannot be read', async () => {
    const made = world({ unreadableAccount: true });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('does not say the key may remain while an account in the scan cannot be read', async () => {
    const made = world({ unreadableAccount: true, deviceUnreadable: true, ...roleGone });
    made.machine.start();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).not.toContain('keyMayRemain');
    expect(made.calls.delete).toBe(0);
  });
});

describe('a balance without a stop slot', () => {
  it('sweeps the float from bring it home after a reload that kept no stop slot', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-sweep' }],
      sweepVerdict: 'landed_failed',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(stayedAmount(made.machine.screen())?.length).toBeGreaterThan(0);
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
  });

  it('keeps the key when a zero balance has no pin at all', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-zero' }],
      sweepVerdict: 'landed_failed',
      floatLamports: 0n,
      finalizedSlot: null,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(made.calls.sweep).toBe(0);
  });

  it('deletes the key when a zero balance is pinned to a fresh finalized slot', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-pin' }],
      sweepVerdict: 'landed_failed',
      floatLamports: 0n,
      finalizedSlot: 500n,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    made.machine.bringFloat();
    await made.machine.settled();
    expect(made.calls.delete).toBe(1);
    expect(made.calls.sweep).toBe(0);
  });

  it('sweeps once a fresh scan shows a not-our-key mark is stale', async () => {
    const made = world({ device: addressOf(9) });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(1);
    expect(made.calls.delete).toBe(1);
  });
});

describe('a sweep that was unknown and then final', () => {
  it('deletes the key and drops the cannot-tell sentence after a reload', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-final' }],
      sweepVerdict: 'final',
      floatLamports: 0n,
      finalizedSlot: 500n,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.delete).toBe(1);
    expect(keysOf(made.machine.screen())).not.toContain('sweepUnknown');
  });
});

describe('a final sweep whose rescan fails', () => {
  it('does not say the fee money stayed when the balance is already zero', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-zero-scan' }],
      sweepVerdict: 'final',
      floatLamports: 0n,
      discover: 'throw',
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });
});

describe('a refused guard after a stop', () => {
  it('stays quiet while the scan still shows the role, then offers the fee button once it does not', async () => {
    const made = world();
    await ready(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
    releaseRole(made);
    made.machine.retry();
    await made.machine.settled();
    expect(stayedAmount(made.machine.screen())?.length).toBeGreaterThan(0);
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
  });
});

describe('a permission this phone did not give the AI', () => {
  it('uses its own stop sheet, partial line, and result for a permission and for an account it did not set up', async () => {
    const ai = world();
    await ready(ai);
    expect(stopLine(ai.machine.screen())).toBe('sheetStop');
    const permission = world({ device: addressOf(9), started: [CONFIG] });
    await ready(permission);
    expect(stopLine(permission.machine.screen())).toBe('sheetStopNeutral');
    const stranger = world({ device: addressOf(9) });
    await ready(stranger);
    expect(stopLine(stranger.machine.screen())).toBe('sheetStopNeutral');

    const partial = world({
      device: addressOf(9),
      started: [CONFIG],
      removed: [1, 2],
      remaining: [3],
      continues: true,
    });
    await ready(partial, 'both');
    partial.machine.confirm();
    await partial.machine.settled();
    expect(shown(partial.machine.screen()).statuses).toContainEqual({
      key: 'partialNeutral',
      done: 2,
      total: 3,
    });

    const finished = world({ device: addressOf(9), started: [CONFIG] });
    await ready(finished);
    finished.flags.roles = false;
    finished.flags.spend = false;
    finished.machine.confirm();
    await finished.machine.settled();
    expect(keysOf(finished.machine.screen())).not.toContain('donePermission');
    finished.time.advance(120_000);
    await finished.machine.settled();
    finished.flags.height = 1000n + RECHECK_SLOTS + 1n;
    finished.time.advance(POLL_INTERVAL_MS);
    await finished.machine.settled();
    expect(keysOf(finished.machine.screen())).toContain('donePermission');
    expect(keysOf(finished.machine.screen())).not.toContain('doneStop');
  });

  it('keeps the permission result when the home step follows the stop', async () => {
    const made = world({
      device: addressOf(9),
      started: [CONFIG],
      continues: true,
      removed: [1],
      remaining: [],
      sheet: 'stop_and_home',
    });
    await ready(made, 'both');
    expect(stopLine(made.machine.screen())).toBe('sheetStopNeutral');
    made.flags.roles = false;
    made.flags.ownRole = false;
    made.machine.confirm();
    await made.machine.settled();
    expect(made.calls.home).toBeGreaterThan(0);
    expect(keysOf(made.machine.screen())).not.toContain('donePermission');
    made.time.advance(120_000);
    await made.machine.settled();
    made.flags.height = 1000n + RECHECK_SLOTS + 1n;
    made.time.advance(POLL_INTERVAL_MS);
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('donePermission');
    expect(keysOf(made.machine.screen())).not.toContain('doneStop');
  });
});

describe('a stop that cannot read its key', () => {
  it('says the key may remain once the stop is final and no live role is left', async () => {
    const made = world();
    await ready(made);
    made.flags.holdGate = true;
    made.flags.deviceUnreadable = true;
    made.machine.confirm();
    await turn();
    expect(made.calls.stop).toBe(2);
    made.flags.deviceUnreadable = false;
    releaseRole(made);
    made.releaseGate({ ok: true, permit: permitOf(made.flags, made.time.now(), 'stop') });
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyMayRemain');
    expect(made.calls.delete).toBe(0);
  });
});

describe('a final sweep that another tab may have reused', () => {
  it('keeps a funded key, keeps a key a role holds, and deletes only an empty one', async () => {
    const funded = await swept();
    expect(funded.calls.sweep).toBe(1);
    funded.flags.floatAfterSweep = 80_000n;
    funded.releaseSweepFollow(followed('final'));
    await funded.machine.settled();
    expect(funded.calls.delete).toBe(0);
    expect(stayedAmount(funded.machine.screen())).toBe(solAmount(80_000n));

    const reused = await swept();
    expect(reused.calls.sweep).toBe(1);
    reused.flags.roles = true;
    reused.flags.ownRole = true;
    reused.releaseSweepFollow(followed('final'));
    await reused.machine.settled();
    expect(reused.calls.delete).toBe(0);
    expect(keysOf(reused.machine.screen())).not.toContain('floatStayed');

    const empty = await swept();
    expect(empty.calls.sweep).toBe(1);
    empty.releaseSweepFollow(followed('final'));
    await empty.machine.settled();
    expect(empty.calls.delete).toBe(1);
    expect(keysOf(empty.machine.screen())).not.toContain('floatStayed');

    const stale = await swept({ balanceSlot: 100n, sweepSlot: 500n, floatAfterSweep: 0n });
    expect(stale.calls.sweep).toBe(1);
    stale.releaseSweepFollow(followed('final'));
    await stale.machine.settled();
    expect(stale.calls.delete).toBe(0);
    expect(keysOf(stale.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(stale.machine.screen())).not.toContain('floatStayed');
  });

  it('keeps the key when the scan after a final sweep was overtaken, even at zero', async () => {
    const made = await swept();
    made.flags.holdDiscover = true;
    const seen = made.calls.discover;
    made.releaseSweepFollow(followed('final'));
    await turn();
    expect(made.calls.discover).toBe(seen + 1);
    made.machine.retry();
    await turn();
    expect(made.calls.discover).toBe(seen + 2);
    made.releaseDiscover();
    await turn();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
    made.flags.holdDiscover = false;
    made.flags.holdSweepFollow = false;
    for (let step = 0; step < 6; step += 1) made.releaseDiscover();
    await made.machine.settled();
  });

  it('keeps the key when the scan after a final sweep failed, even at zero', async () => {
    const made = await swept();
    made.flags.discover = 'throw';
    made.releaseSweepFollow(followed('final'));
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('keeps the key when a final sweep has no slot', async () => {
    const made = await swept();
    made.releaseSweepFollow(followed('final', null));
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });
});

describe('an automatic pass whose scan was overtaken', () => {
  it('records the fee button after a final stop, and the tap scans before it sweeps', async () => {
    const made = world();
    await ready(made);
    releaseRole(made);
    made.flags.holdDiscover = true;
    const seen = made.calls.discover;
    made.machine.confirm();
    await turn();
    expect(made.calls.discover).toBe(seen + 1);
    made.releaseDiscover();
    await turn();
    expect(made.calls.discover).toBe(seen + 2);
    made.releaseDiscover();
    await turn();
    expect(made.calls.discover).toBe(seen + 3);
    made.machine.retry();
    await turn();
    expect(made.calls.discover).toBe(seen + 4);
    made.releaseDiscover();
    await turn();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(stayedAmount(made.machine.screen())).toBeNull();
    const tapped = made.calls.discover;
    made.machine.bringFloat();
    await turn();
    expect(made.calls.discover).toBe(tapped + 1);
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    made.flags.holdDiscover = false;
    for (let step = 0; step < 6; step += 1) made.releaseDiscover();
    await made.machine.settled();
  });

  it('after a resumed final sweep whose scan fails and whose balance cannot be read, says the key stayed', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-over' }],
      sweepVerdict: 'final',
      holdSweepFollow: true,
      floatLamports: 0n,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled('follow');
    made.flags.discover = 'throw';
    made.flags.floatThrows = true;
    made.releaseSweepFollow(followed('final'));
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('after a resumed final sweep whose scan fails and whose balance is zero, says the key stayed', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-over' }],
      sweepVerdict: 'final',
      holdSweepFollow: true,
      floatLamports: 0n,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled('follow');
    made.flags.discover = 'throw';
    made.releaseSweepFollow(followed('final'));
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
  });

  it('after a resumed final sweep whose zero cannot be pinned, says the key stayed and deletes nothing', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-over' }],
      sweepVerdict: 'final',
      holdSweepFollow: true,
      floatLamports: 0n,
      finalizedSlot: null,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled('follow');
    made.releaseSweepFollow(followed('final'));
    await made.machine.settled();
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
  });

  it('says the key could not be removed after a resumed final sweep, and the retry scans before it deletes', async () => {
    const made = world({
      entries: [{ ...saved(), operation: 'sweep', signature: 'sig-over' }],
      sweepVerdict: 'final',
      holdSweepFollow: true,
      floatLamports: 0n,
      finalizedSlot: 500n,
      ...roleGone,
    });
    made.machine.start();
    await made.machine.settled('follow');
    shown(made.machine.screen());
    made.flags.holdDiscover = true;
    const seen = made.calls.discover;
    made.releaseSweepFollow(followed('final'));
    await turn();
    expect(made.calls.discover).toBe(seen + 1);
    made.machine.retry();
    await turn();
    expect(made.calls.discover).toBe(seen + 2);
    made.releaseDiscover();
    await turn();
    expect(made.calls.sweep).toBe(0);
    expect(made.calls.delete).toBe(0);
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    expect(keysOf(made.machine.screen())).not.toContain('floatStayed');
    const tapped = made.calls.discover;
    made.machine.removeKey();
    await turn();
    expect(made.calls.discover).toBe(tapped + 1);
    expect(made.calls.delete).toBe(0);
    made.releaseDiscover();
    await turn();
    expect(made.calls.delete).toBe(0);
    made.releaseDiscover();
    await turn();
    expect(made.calls.delete).toBe(1);
    made.flags.holdSweepFollow = false;
    made.flags.holdDiscover = false;
    for (let step = 0; step < 6; step += 1) made.releaseDiscover();
    await made.machine.settled();
  });
});

describe('a setup that lands while the exit block is open', () => {
  it('scans again and hides the sentence that the permission is gone', async () => {
    const made = world({ deleteThrows: true, floatLamports: 0n, finalizedSlot: 500n });
    await ready(made);
    releaseRole(made);
    made.machine.confirm();
    await made.machine.settled();
    expect(keysOf(made.machine.screen())).toContain('keyNotRemoved');
    const seen = made.calls.discover;
    made.flags.roles = true;
    made.flags.ownRole = true;
    rescanLanding();
    await made.machine.settled();
    expect(made.calls.discover).toBeGreaterThan(seen);
    expect(keysOf(made.machine.screen())).not.toContain('keyNotRemoved');
    expect(activeOf(made.machine.screen()).heading).toBe('aiOn');
    made.machine.forget();
  });
});
