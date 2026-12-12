import { readAllowance } from '@voxsol/allowance';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { readSolUsd } from '@/features/chain/sol-usd-oracle';
import type { Holdings } from '@/features/portfolio/holdings';
import { readBalances } from '../balances';
import { loadDeviceSigner } from '../device/key';
import { openDeviceKeyStore, type DeviceKeyStore } from '../device/store';
import type { SetupPin } from '../gate/setup-landed';
import type { SpendChain, SpendLoaded } from '../gate/spend-types';
import { openPresetStore, type PresetStore } from '../presets';
import { setupPin } from '../setup/chain-pin';
import { balancesRead } from '../setup/chain-reads';
import { portfolioFromHoldings } from '../setup/quote';
import type { SolPricePair } from './sol-amount';

/** The browser chain as the spend gate reads it. A throw is an unreadable chain. */
export function spendChain(chain: BrowserChain): SpendChain {
  return {
    check: { loadLookupTables: chain.check.loadLookupTables },
    getLatestBlockhash: (slot) => chain.getLatestBlockhash(slot),
    sendTransaction: (wire) => chain.sendTransaction(wire),
    getAccounts: async (addresses) => {
      try {
        const snap = await chain.check.rpc.getAccounts(addresses);
        return { slot: snap.slot, accounts: snap.accounts };
      } catch {
        return null;
      }
    },
    simulate: async (wire, addresses, minContextSlot) => {
      try {
        const answer = await chain.check.rpc.simulate(wire, addresses, minContextSlot);
        const slot = chain.simulationSlot();
        if (slot === null || slot < minContextSlot) return null;
        return { slot, answer };
      } catch {
        return null;
      }
    },
    readOracle: (minContextSlot) => oraclePrice(chain, minContextSlot),
  };
}

async function oraclePrice(chain: BrowserChain, minContextSlot: bigint) {
  try {
    const read = await chain.readOracle(minContextSlot);
    if (!read.ok) return null;
    const priced = readSolUsd(read.value);
    return priced.ok ? priced.price : null;
  } catch {
    return null;
  }
}

/**
 * Pyth plus its confidence, and the portfolio's own SOL price.
 * Either one alone is not a price this screen will spend against.
 */
export async function readSolPair(
  chain: BrowserChain,
  holdings: Holdings,
): Promise<SolPricePair | null> {
  const portfolio = portfolioFromHoldings(holdings);
  if (portfolio === null) return null;
  const priced = await oraclePrice(chain, chain.simulationSlot() ?? 0n);
  if (priced === null) return null;
  return { price: priced.price, conf: priced.conf, portfolio };
}

export interface SpendStores {
  readonly device: DeviceKeyStore;
  readonly presets: PresetStore;
}

/** A fresh account, the loaded device key, then the pin, so the pin is not the older read. */
export async function loadSpendSession(
  chain: BrowserChain,
  userId: string,
  stores?: SpendStores,
): Promise<SpendLoaded | null> {
  try {
    return await sessionOf(chain, userId, stores);
  } catch {
    return null;
  }
}

async function sessionOf(
  chain: BrowserChain,
  userId: string,
  stores?: SpendStores,
): Promise<SpendLoaded | null> {
  const opened = await openSession(userId, stores);
  if (opened === null) return null;
  const { signer, record } = opened;
  const snap = await chain.check.rpc.getAccounts([record.config, signer.address]);
  const configAccount = snap.accounts[0] ?? null;
  if (configAccount === null) return null;
  const view = viewOf(configAccount.data, snap.slot);
  if (view === null) return null;
  const balances = await readBalances(record.config, record.preset.main, balancesRead(chain));
  if (!balances.ok) return null;
  const pin = await pinOf(chain);
  if (pin === null) return null;
  const deviceAccount = snap.accounts[1] ?? null;
  // The key this browser will sign with, not a device address a caller stored.
  const preset = { ...record.preset, device: signer.address };
  return {
    config: record.config,
    bytes: Uint8Array.from(configAccount.data),
    slot: snap.slot,
    view,
    balances: balances.balances,
    pin,
    preset,
    feeLamports: deviceAccount === null ? 0n : deviceAccount.lamports,
    device: signer.address,
    session: record.preset.main,
  };
}

async function openSession(userId: string, stores?: SpendStores) {
  const [store, presets] = await Promise.all([
    stores?.device ?? openDeviceKeyStore(),
    stores?.presets ?? openPresetStore(),
  ]);
  const [loaded, record] = await Promise.all([
    loadDeviceSigner(store, userId),
    presets.get(userId),
  ]);
  if (!loaded.ok || record === null) return null;
  return { signer: loaded.signer, record };
}

function viewOf(data: Uint8Array, slot: bigint) {
  try {
    return readAllowance(Uint8Array.from(data), slot);
  } catch {
    return null;
  }
}

async function pinOf(chain: BrowserChain): Promise<SetupPin | null> {
  try {
    const raw = await setupPin(chain)();
    if (raw.ok) return { ok: true, slot: raw.slot };
    return { ok: false, problem: raw.problem };
  } catch {
    return null;
  }
}
