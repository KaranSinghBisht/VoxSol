import { describe, expect, it } from 'vitest';
import type { ChainResult } from '@/features/chain/json-rpc';
import type { LatestBlockhash } from '@/features/chain/browser-chain';
import { lifeBoundOn } from '../life-bound';
import { LIFE_LAG_BLOCKS } from '../send-state';
import { MAX_SIGNED, storageSignedMemory } from '../signed-memory';

const SIGNATURE = '5'.repeat(88);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** What a planned send sends, as the mark keeps it. */
const FACTS = { token: 'SOL', amount: 50_000_000n, recipient: '1'.repeat(32) } as const;

function fakeStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
    removeItem: (key: string) => {
      items.delete(key);
    },
  };
}

describe('the signatures this browser made', () => {
  it('keeps each one, its bound and its verdict across a reload', () => {
    const storage = fakeStorage();
    storageSignedMemory(storage).remember(id(1), {
      signature: SIGNATURE,
      lifeBound: 18_446_744_073_709_551_615n,
      verdict: null,
    });
    const reloaded = storageSignedMemory(storage);
    expect(reloaded.recall(id(1))).toEqual({
      signature: SIGNATURE,
      lifeBound: 18_446_744_073_709_551_615n,
      verdict: null,
    });
    reloaded.remember(id(1), { signature: SIGNATURE, lifeBound: 5n, verdict: 'never' });
    expect(storageSignedMemory(storage).recall(id(1))?.verdict).toBe('never');
    expect(reloaded.recall(id(2))).toBeNull();
  });

  it('stores the newest MAX_SIGNED', () => {
    const storage = fakeStorage();
    const memory = storageSignedMemory(storage);
    for (let n = 1; n <= MAX_SIGNED + 5; n += 1) {
      memory.remember(id(n), { signature: SIGNATURE, lifeBound: BigInt(n), verdict: null });
      memory.markPlanned(id(n), FACTS);
    }
    const reloaded = storageSignedMemory(storage);
    expect(reloaded.recall(id(5))).toBeNull();
    expect(reloaded.plannedHere(id(5), FACTS)).toBe(false);
    expect(reloaded.recall(id(6))?.lifeBound).toBe(6n);
    expect(reloaded.plannedHere(id(6), FACTS)).toBe(true);
    expect(reloaded.recall(id(MAX_SIGNED + 5))?.lifeBound).toBe(BigInt(MAX_SIGNED + 5));
  });

  it('reads nothing from storage that holds anything else', () => {
    const tampered = fakeStorage({
      'voxsol.signed-sends': JSON.stringify({
        [id(1)]: { signature: 'not base58!', lifeBound: '5', verdict: null },
      }),
      'voxsol.planned-sends': JSON.stringify(['not a uuid']),
    });
    expect(storageSignedMemory(tampered).recall(id(1))).toBeNull();
    expect(storageSignedMemory(tampered).plannedHere('not a uuid', FACTS)).toBe(false);
    expect(storageSignedMemory(fakeStorage({ 'voxsol.signed-sends': '{' })).recall(id(1))).toBe(
      null,
    );
  });

  it('keeps to the rules for this page when storage is blocked, and only for this page', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const memory = storageSignedMemory(blocked);
    memory.markPlanned(id(1), FACTS);
    expect(memory.plannedHere(id(1), FACTS)).toBe(true);
    memory.remember(id(1), { signature: SIGNATURE, lifeBound: 1n, verdict: null });
    expect(memory.recall(id(1))?.signature).toBe(SIGNATURE);
    const reloaded = storageSignedMemory(blocked);
    expect([reloaded.recall(id(1)), reloaded.plannedHere(id(1), FACTS)]).toEqual([null, false]);
  });

  it('drops the planned mark when the signature can’t be stored, so a reload never offers Review', () => {
    const storage = fakeStorage();
    const memory = storageSignedMemory(storage);
    memory.markPlanned(id(1), FACTS);
    memory.markPlanned(id(2), FACTS);
    const full = {
      ...storage,
      setItem: (key: string, value: string) => {
        if (key === 'voxsol.signed-sends') throw new Error('QuotaExceededError');
        storage.setItem(key, value);
      },
    };
    storageSignedMemory(full).remember(id(1), {
      signature: SIGNATURE,
      lifeBound: 1n,
      verdict: null,
    });
    const reloaded = storageSignedMemory(storage);
    expect(reloaded.recall(id(1))).toBeNull();
    expect(reloaded.plannedHere(id(1), FACTS)).toBe(false);
    expect(reloaded.plannedHere(id(2), FACTS)).toBe(true);
  });

  it('removes every mark when even dropping one can’t be written', () => {
    const storage = fakeStorage();
    storageSignedMemory(storage).markPlanned(id(1), FACTS);
    const stuck = {
      ...storage,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    storageSignedMemory(stuck).remember(id(1), {
      signature: SIGNATURE,
      lifeBound: 1n,
      verdict: null,
    });
    expect(storageSignedMemory(storage).plannedHere(id(1), FACTS)).toBe(false);
  });

  it('offers a planned send only with the token, amount and recipient it was planned with', () => {
    const storage = fakeStorage();
    storageSignedMemory(storage).markPlanned(id(1), FACTS);
    const reloaded = storageSignedMemory(storage);
    expect(reloaded.plannedHere(id(1), FACTS)).toBe(true);
    expect(reloaded.plannedHere(id(1), { ...FACTS, token: 'USDC' })).toBe(false);
    expect(reloaded.plannedHere(id(1), { ...FACTS, amount: 50_000_001n })).toBe(false);
    expect(reloaded.plannedHere(id(1), { ...FACTS, recipient: '2'.repeat(32) })).toBe(false);
    const oldMarks = fakeStorage({ 'voxsol.planned-sends': JSON.stringify([id(1)]) });
    expect(storageSignedMemory(oldMarks).plannedHere(id(1), FACTS)).toBe(false);
  });

  it('prefers what storage holds, so another tab’s later verdict is seen', () => {
    const storage = fakeStorage();
    const tab = storageSignedMemory(storage);
    tab.remember(id(1), { signature: SIGNATURE, lifeBound: 1n, verdict: null });
    storageSignedMemory(storage).remember(id(1), {
      signature: SIGNATURE,
      lifeBound: 1n,
      verdict: 'final',
    });
    expect(tab.recall(id(1))?.verdict).toBe('final');
  });
});

describe('the life bound’s read', () => {
  const latest = (slot: bigint): ChainResult<LatestBlockhash> => ({
    ok: true,
    value: {
      blockhash: '1'.repeat(32) as LatestBlockhash['blockhash'],
      lastValidBlockHeight: 900n,
      slot,
    },
  });

  it('asks a node at least as far along as the check’s simulation, and adds the margin', async () => {
    const asked: (bigint | undefined)[] = [];
    const chain = {
      getLatestBlockhash: (minContextSlot?: bigint) => {
        asked.push(minContextSlot);
        return Promise.resolve(latest(minContextSlot ?? 0n));
      },
      simulationSlot: () => 381_000_002n,
    };
    expect(await lifeBoundOn(chain)()).toBe(900n + LIFE_LAG_BLOCKS);
    expect(asked).toEqual([381_000_002n]);
  });

  it('sets no minimum before any simulation, and gives no bound when the read fails', async () => {
    const asked: (bigint | undefined)[] = [];
    const chain = {
      getLatestBlockhash: (minContextSlot?: bigint) => {
        asked.push(minContextSlot);
        return Promise.resolve({ ok: false, failure: 'malformed' } as const);
      },
      simulationSlot: () => null,
    };
    expect(await lifeBoundOn(chain)()).toBeNull();
    expect(asked).toEqual([undefined]);
  });
});
