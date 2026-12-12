import { describe, expect, it } from 'vitest';
import { statusAt, statusFromPoint } from '../src/chain/status';

describe('a signature is read from the finalized point first', () => {
  it('reads the point before the status and counts absent only at that point', async () => {
    const order: string[] = [];
    const status = await statusFromPoint(
      () => {
        order.push('point');
        return Promise.resolve({ height: 50n, slot: 100n });
      },
      () => {
        order.push('status');
        return Promise.resolve({ slot: 100n, value: null });
      },
    );
    expect(order).toEqual(['point', 'status']);
    expect(status).toEqual({ seen: 'absent', finalizedHeight: 50n });
  });

  it('does not read status when the finalized point is missing', async () => {
    let read = false;
    const status = await statusFromPoint(
      () => Promise.resolve(null),
      () => {
        read = true;
        return Promise.resolve({ slot: 1n, value: null });
      },
    );
    expect(status).toBeNull();
    expect(read).toBe(false);
  });

  it('does not count a lagging absent status, so a landed transaction is not expired', () => {
    const point = { height: 500n, slot: 1000n };
    expect(statusAt(point, { slot: 999n, value: null })).toBeNull();
    expect(statusAt(point, { slot: 1000n, value: null })).toEqual({
      seen: 'absent',
      finalizedHeight: 500n,
    });
    expect(
      statusAt(point, { slot: 999n, value: { confirmationStatus: 'finalized', err: null } }),
    ).toEqual({ seen: 'finalized', failed: false });
  });
});
