import { readFileSync } from 'node:fs';
import { getAddressDecoder, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { ChainVerdict } from '@/features/send/send-follow-view';
import { issuePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import type { SetupEvent } from '../setup/model';
import { emptyRefs, emptyRun, startApprove, type StepHooks } from '../setup/run-actions';

/**
 * On 14 Dec 2026 the owner approved the last setup step and the screen did not
 * change while Solana settled it, so he tapped Approve again, and each tap
 * asked for the passkey. A step now holds the tap until it is settled, and
 * the screen says it is waiting.
 */

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

function summary(): PermitSummary {
  const signer = addr(3);
  return {
    operation: 'setup',
    config: addr(4),
    signer,
    observed: {
      movements: [],
      fee: { payer: signer, paidByUser: true, base: 5_000n, priority: 10_000n },
      deposits: {
        intoOwnAccounts: 0n,
        refundedFromOwnAccounts: 0n,
        openedForOthers: [],
        openedOwnAccounts: [],
      },
      authorityChanges: [],
      closedAccounts: [],
      wallet: { lamportsBefore: 0n, lamportsAfter: 0n },
      accounts: [],
    },
    feeLamports: 15_000n,
    leftBehind: [],
    stuck: [],
    staleAtMs: 10,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: signer,
    continues: false,
  };
}

function harness() {
  const permit = issuePermit({
    summary: summary(),
    wire: new Uint8Array([1]),
    messageBytes: new Uint8Array([1]),
    operation: 'setup',
    signer: addr(3),
    config: addr(4),
    now: () => 0,
    mintedAtMs: 0,
    lastValidBlockHeight: 1n,
  });
  const refs = { current: emptyRefs() };
  refs.current.permit = permit;
  refs.current.shown = permit.summary;
  const events: SetupEvent[] = [];
  const box = { run: emptyRun() };
  let passkeys = 0;
  const sign = () => {
    passkeys += 1;
    return Promise.resolve({
      ok: true as const,
      value: { permit, bytes: new Uint8Array([1]) },
      timing: { mfaMs: 0, signMs: 0 },
    });
  };
  const tap = (hooks: StepHooks) =>
    startApprove(
      1,
      'user-1',
      addr(3),
      {} as never,
      sign,
      refs,
      (event) => {
        events.push(event);
      },
      (update) => {
        box.run = typeof update === 'function' ? update(box.run) : update;
      },
      () => true,
      hooks,
    );
  return { refs, events, box, tap, passkeys: () => passkeys };
}

const sentOk = () =>
  Promise.resolve({
    ok: true as const,
    journaled: true,
    accepted: true,
    rejected: false,
    sent: {
      signature: 'sig',
      operation: 'setup' as const,
      config: addr(4),
      signedWire: new Uint8Array([1]),
      lifeBound: 10n,
    },
  });

function held() {
  let settle: (verdict: ChainVerdict) => void = () => undefined;
  const verdict = new Promise<ChainVerdict>((resolve) => {
    settle = resolve;
  });
  return {
    follow: () => verdict,
    settle: (v: ChainVerdict) => {
      settle(v);
    },
  };
}

describe('a setup step on its way to Solana', () => {
  it('says it is sending, and a second tap asks for no passkey', async () => {
    const { refs, events, box, tap, passkeys } = harness();
    const wait = held();
    const first = tap({ send: sentOk, follow: wait.follow, rescan: () => undefined });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(box.run.sending).toBe(true);
    await tap({ send: sentOk, follow: wait.follow });
    expect(passkeys()).toBe(1);
    wait.settle('final');
    await first;
    expect(events).toEqual([{ type: 'landed', last: true }]);
    expect(box.run.sending).toBe(false);
    expect(refs.current.signing).toBe(false);
  });

  it('lets the tap go again once a step did not land', async () => {
    const { refs, box, tap, passkeys } = harness();
    await tap({ send: () => Promise.resolve({ ok: false as const, code: 'busy' as const }) });
    expect(box.run.sending).toBe(false);
    expect(refs.current.signing).toBe(false);
    await tap({ send: () => Promise.resolve({ ok: false as const, code: 'busy' as const }) });
    expect(passkeys()).toBe(2);
  });

  it('holds the Approve and exit buttons on the screen while it waits', () => {
    const frame = readFileSync(new URL('../setup/frame.tsx', import.meta.url), 'utf8');
    expect(frame).toMatch(/if \(!props\.sending\) props\.onApprove\(\)/);
    expect(frame).toMatch(/aria-disabled=\{props\.sending\}/);
    expect(frame.match(/armed=\{props\.exitArmed && !props\.sending\}/g)?.length).toBe(2);
    expect(frame).toMatch(/t\('approve\.loading'\)/);
  });
});
