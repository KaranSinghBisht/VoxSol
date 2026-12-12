import type { Address } from '@solana/kit';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { browserPersistence } from '../device/persistence';
import { loadDeviceSigner } from '../device/key';
import { openDeviceKeyStore } from '../device/store';
import { allowanceJournal } from '../gate/journal';
import { gateSetupStep, type SetupFacts, type SetupResult } from '../gate/setup';
import { setupPin } from './chain-pin';
import type { Drafted } from './arm';

async function storedDevice(userId: string): Promise<Address | null> {
  try {
    const loaded = await loadDeviceSigner(await openDeviceKeyStore(), userId, {
      persistence: browserPersistence,
    });
    return loaded.ok ? loaded.signer.address : null;
  } catch {
    return null;
  }
}

/** One planned transaction, judged by the gate. The input is the draft the person approved. */
export function requestStep(
  chain: BrowserChain,
  userId: string,
  draft: Drafted,
  step: number,
  previousConfig: Uint8Array | null,
): Promise<SetupResult> {
  const facts: SetupFacts = {
    session: draft.input.main,
    input: draft.input,
    config: draft.config,
    previousConfig,
    n: draft.n,
  };
  return gateSetupStep(() => Promise.resolve(facts), step, {
    chain,
    observe: chain.check.rpc,
    now: () => Date.now(),
    journal: allowanceJournal(),
    locks: globalThis.navigator.locks,
    userId,
    pin: setupPin(chain),
    deviceAddress: () => storedDevice(userId),
  });
}

/** What loads one step. Production passes the browser chain. A test passes the chain it built. */
export type PermitAsk<Chain> = (
  chain: Chain,
  userId: string,
  draft: Drafted,
  step: number,
  previousConfig: Uint8Array | null,
) => Promise<SetupResult>;

export type StepAsk = PermitAsk<BrowserChain>;
