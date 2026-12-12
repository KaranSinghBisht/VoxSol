import { address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { ChainVerdict } from '@/features/send/send-follow-view';
import { stopSlotOf } from '../exit/stop-slot';
import type { AllowanceOperation } from '../gate/constants';
import type { AllowanceChain, SentAllowance } from '../gate/types';

const CONFIG = address('11111111111111111111111111111112');

function sent(operation: AllowanceOperation): SentAllowance {
  return {
    signature: 'sig',
    operation,
    config: CONFIG,
    signedWire: new Uint8Array(),
    lifeBound: 1n,
  };
}

function chainAt(
  slot: bigint,
  reads: { count: number },
): Pick<AllowanceChain, 'getSignatureStatus'> {
  return {
    getSignatureStatus: () => {
      reads.count += 1;
      return Promise.resolve({
        ok: true,
        value: { value: { state: 'finalized', failed: false }, contextSlot: slot, source: 'a' },
      });
    },
  };
}

describe('the slot a stop settled at', () => {
  it('is the status context slot for a stop, a stop and home, or a sweep that settled', async () => {
    const cases: [AllowanceOperation, ChainVerdict][] = [
      ['stop', 'final'],
      ['stop_and_home', 'final'],
      ['stop', 'landed_failed'],
      ['sweep', 'final'],
      ['sweep', 'landed_failed'],
    ];
    for (const [operation, verdict] of cases) {
      const reads = { count: 0 };
      expect(await stopSlotOf(chainAt(42n, reads), sent(operation), verdict)).toBe(42n);
      expect(reads.count).toBe(1);
    }
  });

  it('asks the chain nothing for a pay, a trade, setup, move home, or a stop not yet settled', async () => {
    const cases: [AllowanceOperation, ChainVerdict][] = [
      ['pay', 'final'],
      ['trade', 'final'],
      ['setup', 'final'],
      ['move_home', 'final'],
      ['stop', 'undecided'],
      ['stop', 'never'],
      ['sweep', 'undecided'],
      ['sweep', 'never'],
    ];
    for (const [operation, verdict] of cases) {
      const reads = { count: 0 };
      expect(await stopSlotOf(chainAt(42n, reads), sent(operation), verdict)).toBeNull();
      expect(reads.count, `${operation} ${verdict}`).toBe(0);
    }
  });

  it('is unknown when the status read fails or throws', async () => {
    const refused: Pick<AllowanceChain, 'getSignatureStatus'> = {
      getSignatureStatus: () => Promise.resolve({ ok: false, failure: 'unreachable' }),
    };
    expect(await stopSlotOf(refused, sent('stop'), 'final')).toBeNull();
    const thrown: Pick<AllowanceChain, 'getSignatureStatus'> = {
      getSignatureStatus: () => Promise.reject(new Error('broke')),
    };
    expect(await stopSlotOf(thrown, sent('stop'), 'final')).toBeNull();
  });
});
