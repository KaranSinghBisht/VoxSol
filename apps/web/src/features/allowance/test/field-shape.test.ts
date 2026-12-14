import { generateKeyPairSigner, type Address } from '@solana/kit';
import type { Discovery } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { draftSetup, type DraftInput } from '../draft-setup';
import { configBytesOf } from '../setup/config-bytes';
import { fieldShape } from '../setup/field-shape';
import { fakeDeviceKeyStore } from './fake-idb';

/** SOL at $57.20 with Pyth's usual confidence, and the rupee at 92.40: 14 Dec 2026. */
const SOL = { price: 5_720_483_452n, conf: 1_112_758n, portfolio: 5_718_259_250n };
const QUOTE = 92.397;

const persistence = {
  persist: () => Promise.resolve(true),
  persisted: () => Promise.resolve(true),
};

function scan(wallet: Address): Discovery {
  return { ok: true, accounts: [], nextAbsent: { n: 0, config: wallet } };
}

async function addresses(count: number): Promise<Address[]> {
  const list: Address[] = [];
  for (let index = 0; index < count; index += 1) list.push((await generateKeyPairSigner()).address);
  return list;
}

/** The real setup's plan for the same wallet and people, funded in all three tokens. */
async function realPlan(wallet: Address, people: readonly Address[]) {
  const input: DraftInput = {
    userId: 'user-1',
    wallet,
    contacts: people.map((address, index) => ({
      name: `P${String(index)}`,
      address,
      setAside: null,
    })),
    amounts: { sol: 1_000_000n, usdc: 1_000_000n, usdt: 1_000_000n },
    quote: QUOTE,
    sol: SOL,
    discovery: scan(wallet),
    occupancy: [],
    started: [],
    recipient: () => Promise.resolve(null),
  };
  const drafted = await draftSetup(input, { store: fakeDeviceKeyStore(), persistence });
  if (!drafted.ok) throw new Error(`the real setup refused: ${drafted.code}`);
  return drafted.plan.transactions;
}

describe('fieldShape', () => {
  it.each([0, 1, 3])('sizes the amount field like the real setup with %i people', async (count) => {
    const [wallet] = await addresses(1);
    if (wallet === undefined) throw new Error('no wallet');
    const people = await addresses(count);
    const shape = await fieldShape(wallet, people.join('\n'), QUOTE, SOL);
    expect(shape).not.toBeNull();
    const real = await realPlan(wallet, people);
    expect(shape).toEqual({ bytes: configBytesOf(real), transactions: real.length });
  });

  it('refuses four people, an address that is not one, and a price outside the band', async () => {
    const [wallet] = await addresses(1);
    if (wallet === undefined) throw new Error('no wallet');
    expect(await fieldShape(wallet, (await addresses(4)).join('\n'), QUOTE, SOL)).toBeNull();
    expect(await fieldShape(wallet, 'not-an-address', QUOTE, SOL)).toBeNull();
    expect(await fieldShape(wallet, '', 50, SOL)).toBeNull();
  });
});
