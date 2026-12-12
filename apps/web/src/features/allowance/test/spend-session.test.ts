import { getAddressDecoder, type Address } from '@solana/kit';
import { SWIG_PROGRAM_ADDRESS, type AllowancePreset } from '@voxsol/allowance';
import { setUpBeta, type Beta } from '@voxsol/allowance/testing';
import { describe, expect, it } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { createDeviceSigner } from '../device/key';
import type { AllowancePresetRecord } from '../presets';
import { loadSpendSession } from '../spend/live-read';
import { fakeDeviceKeyStore } from './fake-idb';
import { accountAt } from './spend-chain';

const OTHER = getAddressDecoder().decode(new Uint8Array(32).fill(7));
const KEPT = {
  persist: () => Promise.resolve(true),
  persisted: () => Promise.resolve(true),
};

function stored(beta: Beta, device: Address): AllowancePresetRecord {
  const preset: AllowancePreset = { ...beta.plan.preset, device };
  return {
    userId: 'user-1',
    n: 0,
    id: new Uint8Array(32),
    config: beta.plan.accounts.config,
    device,
    preset,
  };
}

function watching(beta: Beta): { readonly chain: BrowserChain; readonly order: string[] } {
  const order: string[] = [];
  const chain = {
    check: {
      rpc: {
        getAccounts: (addresses: readonly Address[]) => {
          order.push('accounts');
          return Promise.resolve({
            slot: beta.svm.getClock().slot,
            accounts: addresses.map((at) => accountAt(beta.svm, at)),
          });
        },
      },
    },
    getAccountInfo: (at: Address) => {
      order.push(at === SWIG_PROGRAM_ADDRESS ? 'pin' : 'info');
      const value = at === SWIG_PROGRAM_ADDRESS ? null : accountAt(beta.svm, at);
      return Promise.resolve({
        ok: true as const,
        value: { value, contextSlot: beta.svm.getClock().slot, source: 'test' },
      });
    },
    getMinimumBalanceForRentExemption: (length: number) =>
      Promise.resolve({
        ok: true as const,
        value: beta.svm.minimumBalanceForRentExemption(BigInt(length)),
      }),
  } as unknown as BrowserChain;
  return { chain, order };
}

describe('a spend session loaded from this browser', () => {
  it('uses the key this browser holds, and reads the pin after the account', async () => {
    const beta = await setUpBeta();
    const store = fakeDeviceKeyStore();
    const created = await createDeviceSigner(store, 'user-1', { persistence: KEPT });
    if (!created.ok) throw new Error(created.problem);
    const { chain, order } = watching(beta);
    const loaded = await loadSpendSession(chain, 'user-1', {
      device: store,
      presets: { get: () => Promise.resolve(stored(beta, OTHER)), put: () => Promise.resolve() },
    });
    if (loaded === null) throw new Error(order.join(','));
    expect(order[0]).toBe('accounts');
    expect(order.indexOf('pin')).toBeGreaterThan(order.indexOf('accounts'));
    expect(loaded.preset.device).toBe(created.signer.address);
    expect(loaded.device).toBe(created.signer.address);
    expect(loaded.pin).toEqual({ ok: false, problem: 'pin_mismatch' });
  });
});
