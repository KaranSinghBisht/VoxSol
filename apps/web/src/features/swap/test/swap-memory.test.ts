import { describe, expect, it } from 'vitest';
import { pageSwapMemory, storageSwapMemory, type SwapSignedRecord } from '../swap-memory';

const SIGNATURE = '5'.repeat(88);
const SIGNED = 'voxsol.signed-swaps';
const PLANNED = 'voxsol.planned-swaps';
/** How many of each it keeps (swap-memory.ts, MAX_KEPT). */
const KEPT = 20;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PLAN = { from: 'USDC', to: 'SOL', amount: 10_000_000n } as const;

const record = (more: Partial<SwapSignedRecord> = {}): SwapSignedRecord => ({
  signature: SIGNATURE,
  lifeBound: 1_000_225n,
  walletPays: true,
  fromSlot: 400_000_000n,
  verdict: null,
  ...more,
});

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

const refuses = () => {
  throw new Error('QuotaExceededError');
};

describe('the swaps signed in this browser', () => {
  it('keeps each one whole across a reload, and the verdict once there is one', () => {
    const storage = fakeStorage();
    const kept = record({ lifeBound: 18_446_744_073_709_551_615n, walletPays: false });
    storageSwapMemory(storage).remember(id(1), kept);
    const reloaded = storageSwapMemory(storage);
    expect(reloaded.recall(id(1))).toEqual(kept);
    expect(reloaded.recall(id(2))).toBeNull();
    reloaded.remember(id(1), record({ verdict: 'never' }));
    expect(storageSwapMemory(storage).recall(id(1))).toEqual(record({ verdict: 'never' }));
  });

  it('reads one from before the slot was kept as slot 0', () => {
    const old = { signature: SIGNATURE, lifeBound: '7', walletPays: true, verdict: null };
    const storage = fakeStorage({ [SIGNED]: JSON.stringify({ [id(1)]: old }) });
    expect(storageSwapMemory(storage).recall(id(1))).toEqual(
      record({ lifeBound: 7n, fromSlot: 0n }),
    );
  });

  it(`stores the newest ${String(KEPT)} of each`, () => {
    const storage = fakeStorage();
    const memory = storageSwapMemory(storage);
    for (let n = 1; n <= KEPT + 1; n += 1) {
      memory.markPlanned(id(n), PLAN);
      memory.remember(id(n), record({ lifeBound: BigInt(n) }));
    }
    const reloaded = storageSwapMemory(storage);
    expect([reloaded.recall(id(1)), reloaded.plannedHere(id(1), PLAN)]).toEqual([null, false]);
    expect(reloaded.recall(id(2))?.lifeBound).toBe(2n);
    expect(reloaded.plannedHere(id(2), PLAN)).toBe(true);
    expect(reloaded.recall(id(KEPT + 1))?.lifeBound).toBe(BigInt(KEPT + 1));
  });

  it('reads nothing from storage that holds anything else', () => {
    const tampered = fakeStorage({
      [SIGNED]: JSON.stringify({
        [id(1)]: { signature: 'no!', lifeBound: '1', walletPays: true, verdict: null },
      }),
      [PLANNED]: JSON.stringify({ [id(1)]: { ...PLAN, amount: '-1' } }),
    });
    const memory = storageSwapMemory(tampered);
    expect([memory.recall(id(1)), memory.plannedHere(id(1), PLAN)]).toEqual([null, false]);
    const broken = storageSwapMemory(fakeStorage({ [SIGNED]: '{', [PLANNED]: '[' }));
    expect([broken.recall(id(1)), broken.plannedHere(id(1), PLAN)]).toEqual([null, false]);
  });
});

describe('the swaps planned in this browser', () => {
  it('are offered after a reload only with the pair and amount they were planned with', () => {
    const storage = fakeStorage();
    storageSwapMemory(storage).markPlanned(id(1), PLAN);
    const { plannedHere } = storageSwapMemory(storage);
    expect(plannedHere(id(1), PLAN)).toBe(true);
    expect(plannedHere(id(2), PLAN)).toBe(false);
    expect(plannedHere(id(1), { ...PLAN, amount: PLAN.amount + 1n })).toBe(false);
    expect(plannedHere(id(1), { ...PLAN, to: 'USDT' })).toBe(false);
    expect(plannedHere(id(1), { ...PLAN, from: 'USDT' })).toBe(false);
  });

  it('lose their mark when the signature can’t be stored, here and after a reload', () => {
    const storage = fakeStorage();
    storageSwapMemory(storage).markPlanned(id(2), PLAN);
    const memory = storageSwapMemory({
      ...storage,
      setItem: (key, value) => {
        if (key === SIGNED) refuses();
        storage.setItem(key, value);
      },
    });
    memory.markPlanned(id(1), PLAN);
    memory.remember(id(1), record());
    // This page still knows the signature; no page offers a second one.
    expect([memory.recall(id(1)), memory.plannedHere(id(1), PLAN)]).toEqual([record(), false]);
    const reloaded = storageSwapMemory(storage);
    expect(reloaded.recall(id(1))).toBeNull();
    expect(reloaded.plannedHere(id(1), PLAN)).toBe(false);
    expect(reloaded.plannedHere(id(2), PLAN)).toBe(true);
  });

  it('keep it when the signature was stored', () => {
    const storage = fakeStorage();
    const memory = storageSwapMemory(storage);
    memory.markPlanned(id(1), PLAN);
    memory.remember(id(1), record());
    expect(storageSwapMemory(storage).plannedHere(id(1), PLAN)).toBe(true);
  });

  it('all lose their marks when even dropping one can’t be written', () => {
    const storage = fakeStorage();
    storageSwapMemory(storage).markPlanned(id(1), PLAN);
    storageSwapMemory({ ...storage, setItem: refuses }).remember(id(1), record());
    expect(storageSwapMemory(storage).plannedHere(id(1), PLAN)).toBe(false);
  });

  it('hold for this page only when storage is blocked altogether', () => {
    const blocked = { getItem: refuses, setItem: refuses, removeItem: refuses };
    const memory = storageSwapMemory(blocked);
    memory.markPlanned(id(1), PLAN);
    expect(memory.plannedHere(id(1), PLAN)).toBe(true);
    memory.remember(id(1), record());
    expect(memory.recall(id(1))).toEqual(record());
    const reloaded = storageSwapMemory(blocked);
    expect([reloaded.recall(id(1)), reloaded.plannedHere(id(1), PLAN)]).toEqual([null, false]);
  });

  it('hold for this page where there is no storage', () => {
    const memory = pageSwapMemory();
    memory.markPlanned(id(1), PLAN);
    expect(memory.plannedHere(id(1), PLAN)).toBe(true);
    expect(pageSwapMemory().plannedHere(id(1), PLAN)).toBe(false);
  });
});
