import { generateKeyPairSigner, type Address } from '@solana/kit';
import { findSwigAccounts, type Discovery } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { draftSetup, type DraftInput } from '../draft-setup';
import type { Persistence } from '../device/persistence';
import { sizeAllowance } from '../sizing';
import { fakeDeviceKeyStore } from './fake-idb';

const SOL = { price: 15_000_000_000n, conf: 15_000_000n, portfolio: 15_000_000_000n };

function persistence(persist: boolean | 'reject'): Persistence {
  return {
    persist: () =>
      persist === 'reject' ? Promise.reject(new Error('no')) : Promise.resolve(persist),
    persisted: () => Promise.resolve(persist === true),
  };
}

function scan(wallet: Address, n = 0): Discovery {
  return { ok: true, accounts: [], nextAbsent: { n, config: wallet } };
}

async function input(overrides: Partial<DraftInput> = {}): Promise<DraftInput> {
  const main = await generateKeyPairSigner();
  const base: DraftInput = {
    userId: 'user-1',
    wallet: main.address,
    contacts: [],
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: 90,
    sol: SOL,
    discovery: scan(main.address),
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  return { ...base, ...overrides, wallet: overrides.wallet ?? base.wallet };
}

describe('draftSetup', () => {
  it('builds a pay-less plan when nobody was chosen, and a pay plan when someone was', async () => {
    const store = fakeDeviceKeyStore();
    const deps = { store, persistence: persistence(true) };
    const nobody = await draftSetup(await input(), deps);
    expect(nobody.ok).toBe(true);
    if (!nobody.ok) return;
    expect(nobody.plan.preset.pay).toBeNull();
    expect(nobody.plan.transactions.length).toBeGreaterThan(0);
    expect(nobody.warning).toBeNull();
    const contact = await generateKeyPairSigner();
    const withPay = await draftSetup(
      await input({
        contacts: [{ name: 'Mummy', address: contact.address, setAside: null }],
      }),
      deps,
    );
    expect(withPay.ok).toBe(true);
    if (!withPay.ok) return;
    expect(withPay.plan.preset.pay).not.toBeNull();
    const derived = await findSwigAccounts(withPay.id);
    expect(withPay.config).toBe(derived.config);
    expect(withPay.n).toBe(0);
  });

  it('refuses a quote it cannot use, an empty funding, and a funding above the ceiling', async () => {
    const deps = { store: fakeDeviceKeyStore(), persistence: persistence(true) };
    const unknown = await draftSetup(await input({ quote: 50 }), deps);
    expect(unknown).toEqual({ ok: false, code: 'value_unknown' });
    const empty = await draftSetup(await input({ amounts: { sol: 0n, usdc: 0n, usdt: 0n } }), deps);
    expect(empty).toEqual({ ok: false, code: 'nothing_funded' });
    const sized = sizeAllowance(90, SOL, false);
    expect(sized.ok).toBe(true);
    if (!sized.ok) return;
    const sol = sized.value.tokens.find((token) => token.symbol === 'SOL');
    const over = await draftSetup(
      await input({ amounts: { sol: (sol?.ceiling ?? 0n) + 1n, usdc: 0n, usdt: 0n } }),
      deps,
    );
    expect(over).toEqual({ ok: false, code: 'above_ceiling' });
  });

  it('refuses a failed scan, an allowance that still has roles or money, and a bad contact', async () => {
    const deps = { store: fakeDeviceKeyStore(), persistence: persistence(true) };
    const failed = await draftSetup(
      await input({ discovery: { ok: false, problem: 'unavailable' } }),
      deps,
    );
    expect(failed).toEqual({ ok: false, code: 'scan_failed' });
    const wallet = (await generateKeyPairSigner()).address;
    const ours = {
      kind: 'ours' as const,
      n: 0,
      config: wallet,
      view: {
        root: wallet,
        rentClaimer: wallet,
        nextRoleId: 1,
        roles: [],
        tailKinds: [],
        slot: 0n,
      },
      hasRoles: true,
      rentClaimer: wallet,
      data: new Uint8Array(),
    };
    const taken = await draftSetup(
      await input({
        wallet,
        discovery: { ok: true, accounts: [ours], nextAbsent: { n: 1, config: wallet } },
        occupancy: [{ config: wallet, hasMoney: false }],
        started: [wallet],
      }),
      deps,
    );
    expect(taken).toEqual({ ok: false, code: 'allowance_exists' });
    const rich = { ...ours, hasRoles: false };
    const money = await draftSetup(
      await input({
        wallet,
        discovery: { ok: true, accounts: [rich], nextAbsent: { n: 1, config: wallet } },
        occupancy: [{ config: wallet, hasMoney: true }],
        started: [wallet],
      }),
      deps,
    );
    expect(money).toEqual({ ok: false, code: 'allowance_exists' });
    const self = await draftSetup(
      await input({
        wallet,
        contacts: [{ name: 'Mummy', address: wallet, setAside: null }],
      }),
      deps,
    );
    expect(self).toEqual({ ok: false, code: 'recipient_is_sender' });
  });

  it('skips an account this browser did not start and uses the next absent id', async () => {
    const deps = { store: fakeDeviceKeyStore(), persistence: persistence(true) };
    const wallet = (await generateKeyPairSigner()).address;
    const base = {
      kind: 'ours' as const,
      n: 0,
      config: wallet,
      view: {
        root: wallet,
        rentClaimer: wallet,
        nextRoleId: 1,
        roles: [],
        tailKinds: [],
        slot: 0n,
      },
      rentClaimer: wallet,
      data: new Uint8Array(),
    };
    const shapes = [
      { name: 'empty', hasRoles: false, hasMoney: false },
      { name: 'dust', hasRoles: false, hasMoney: true },
      { name: 'token', hasRoles: false, hasMoney: true },
      { name: 'role', hasRoles: true, hasMoney: false },
    ];
    for (const shape of shapes) {
      const drafted = await draftSetup(
        await input({
          wallet,
          discovery: {
            ok: true,
            accounts: [{ ...base, hasRoles: shape.hasRoles }],
            nextAbsent: { n: 1, config: wallet },
          },
          occupancy: [{ config: wallet, hasMoney: shape.hasMoney }],
          started: [],
        }),
        deps,
      );
      expect(drafted.ok, shape.name).toBe(true);
      if (!drafted.ok) return;
      expect(drafted.n, shape.name).toBe(1);
    }
  });

  it('warns when the browser may clear the key, and still returns the plan', async () => {
    const drafted = await draftSetup(await input(), {
      store: fakeDeviceKeyStore(),
      persistence: persistence('reject'),
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.warning).toBe('may_be_cleared');
  });
});
