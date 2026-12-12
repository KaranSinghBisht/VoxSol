import { describe, expect, it } from 'vitest';
import { followUntilSettled, verdictOf, type ChainStatus } from '../src/follow';

describe('verdictOf', () => {
  it('keeps a seen signature pending even when the blockhash is old', () => {
    expect(verdictOf({ seen: 'pending' }, 1n)).toBe('pending');
  });

  it('is final only when the node finalized it without an error', () => {
    expect(verdictOf({ seen: 'finalized', failed: false }, 1n)).toBe('final');
    expect(verdictOf({ seen: 'finalized', failed: true }, 1n)).toBe('failed');
  });

  it('is expired only when the signature is absent and the height is past the blockhash', () => {
    expect(verdictOf({ seen: 'absent', finalizedHeight: 10n }, 10n)).toBe('pending');
    expect(verdictOf({ seen: 'absent', finalizedHeight: 11n }, 10n)).toBe('expired');
  });
});

describe('followUntilSettled', () => {
  it('waits on the promise it is given and stops at the first settled status', async () => {
    const reads: ChainStatus[] = [{ seen: 'pending' }, { seen: 'finalized', failed: false }];
    let index = 0;
    let waits = 0;
    const verdict = await followUntilSettled(
      () => Promise.resolve(reads[index++] ?? null),
      () => {
        waits += 1;
        return Promise.resolve();
      },
      () => false,
      10n,
    );
    expect(verdict).toBe('final');
    expect(waits).toBe(1);
  });

  it('does not treat a missing answer as expired', async () => {
    const reads: (ChainStatus | null)[] = [null, { seen: 'absent', finalizedHeight: 11n }];
    let index = 0;
    const verdict = await followUntilSettled(
      () => Promise.resolve(reads[index++] ?? null),
      () => Promise.resolve(),
      () => false,
      10n,
    );
    expect(verdict).toBe('expired');
    expect(index).toBe(2);
  });

  it('returns pending when the caller stops it', async () => {
    const verdict = await followUntilSettled(
      () => Promise.resolve({ seen: 'pending' }),
      () => Promise.resolve(),
      () => true,
      10n,
    );
    expect(verdict).toBe('pending');
  });
});
