import { describe, expect, it } from 'vitest';
import { openReview, requestIdFor, settlePlan } from '../review-link';
import {
  claimSettlement,
  serverErrorCode,
  settlementOf,
  watchSettlement,
  WATCH_IDLE,
} from '../plan-settlement';
import { ID, SEND_FIELDS, USER } from './fixtures';

describe('what a plan did with the request id', () => {
  it('spends the id only once the plan has been answered', () => {
    expect(settlementOf('planning', null)).toBeNull();
    expect(settlementOf('cancelled', null)).toBeNull();
    expect(settlementOf('checking', null)).toBe('linked');
    expect(settlementOf('ready', null)).toBe('linked');
    expect(settlementOf('sent', null)).toBe('linked');
    expect(settlementOf('swapped', null)).toBe('linked');
  });

  it('keeps the id when the plan failed for another reason, and drops it for gone or mismatch', () => {
    expect(settlementOf('refused', 'request_gone')).toBe('gone');
    expect(settlementOf('refused', 'request_answered')).toBe('answered');
    expect(settlementOf('refused', 'request_expired')).toBe('expired');
    expect(settlementOf('refused', 'request_mismatch')).toBe('gone');
    expect(settlementOf('refused', 'request_paused')).toBe('retry');
    const paused = settlePlan(openReview(USER, ID, 'claude', SEND_FIELDS), 'retry');
    expect(requestIdFor(paused, SEND_FIELDS)).toBe(ID);
    expect(settlementOf('refused', 'insufficient_balance')).toBe('retry');
    expect(settlementOf('not_available', null)).toBe('retry');
    expect(serverErrorCode({ phase: 'ready' })).toBeNull();
    expect(
      serverErrorCode({
        phase: 'refused',
        refusal: { kind: 'server', error: { error: 'request_gone' } },
      }),
    ).toBe('request_gone');
  });

  it('spends the id when the AI allowance claimed it, and leaves the rest to the inbox', () => {
    expect(claimSettlement('claimed')).toBe('linked');
    expect(claimSettlement('already')).toBe('linked');
    expect(claimSettlement('refused')).toBe('retry');
    expect(claimSettlement('lost')).toBe('retry');
  });

  it('ignores a refusal that was already on screen until this tap has entered planning', () => {
    const armed = { ...WATCH_IDLE, armed: true };
    expect(watchSettlement(armed, 'refused', 'request_gone').settlement).toBeNull();
    const planning = watchSettlement(armed, 'planning', null);
    expect(planning.settlement).toBeNull();
    expect(watchSettlement(planning.watch, 'checking', null).settlement).toBe('linked');
    const gone = watchSettlement(planning.watch, 'refused', 'request_mismatch');
    expect(gone.settlement).toBe('gone');
    expect(watchSettlement(gone.watch, 'refused', 'request_mismatch').settlement).toBeNull();
    expect(watchSettlement(WATCH_IDLE, 'checking', null).settlement).toBeNull();
  });
});
