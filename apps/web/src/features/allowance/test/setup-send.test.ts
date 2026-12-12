import { getAddressDecoder, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { Journal } from '../gate/journal';
import { issuePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import { sendSetup } from '../setup/send';
import { memoryLocks } from './memory';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

function permit(slot: bigint) {
  const signer = addr(3);
  const summary: PermitSummary = {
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
    staleAtMs: 1,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: signer,
    continues: true,
  };
  return issuePermit({
    summary,
    wire: new Uint8Array([1]),
    messageBytes: new Uint8Array([1]),
    operation: 'setup',
    signer,
    config: summary.config,
    now: () => 0,
    mintedAtMs: 0,
    lastValidBlockHeight: 1n,
    chainSlot: slot,
  });
}

function world(): {
  sends: () => number;
  chain: { sendTransaction: (wire: string) => Promise<{ ok: true; value: string }> };
  journal: Journal;
} {
  let sent = 0;
  const journal: Journal = {
    get: () => Promise.resolve({ status: 'empty' }),
    put: () => Promise.resolve(),
    remove: () => Promise.resolve(false),
  };
  return {
    sends: () => sent,
    chain: {
      sendTransaction: () => {
        sent += 1;
        return Promise.resolve({ ok: true as const, value: 'sig' });
      },
    },
    journal,
  };
}

describe('the pin before a setup is sent', () => {
  it('does not send when the pin does not match, or is older than the permit', async () => {
    const first = world();
    const mismatch = await sendSetup(
      {
        permit: permit(10n),
        signed: new Uint8Array([1]),
        userId: 'u',
        chain: first.chain,
        journal: first.journal,
      },
      () => Promise.resolve({ ok: false as const, problem: 'pin_mismatch' as const }),
      memoryLocks(),
    );
    expect(mismatch).toEqual({ ok: false, code: 'pin_mismatch' });
    expect(first.sends()).toBe(0);
    const second = world();
    const older = await sendSetup(
      {
        permit: permit(10n),
        signed: new Uint8Array([1]),
        userId: 'u',
        chain: second.chain,
        journal: second.journal,
      },
      () => Promise.resolve({ ok: true as const, slot: 4n, source: 'node' }),
      memoryLocks(),
    );
    expect(older).toEqual({ ok: false, code: 'pin_mismatch' });
    expect(second.sends()).toBe(0);
  });

  it('does not send when the pin cannot be read', async () => {
    const gate = world();
    const result = await sendSetup(
      {
        permit: permit(10n),
        signed: new Uint8Array([1]),
        userId: 'u',
        chain: gate.chain,
        journal: gate.journal,
      },
      () => Promise.reject(new Error('down')),
      memoryLocks(),
    );
    expect(result).toEqual({ ok: false, code: 'chain_unavailable' });
    expect(gate.sends()).toBe(0);
  });
});
