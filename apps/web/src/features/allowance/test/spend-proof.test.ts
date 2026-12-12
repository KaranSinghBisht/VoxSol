import { address, getAddressDecoder } from '@solana/kit';
import type { ClaimedAsk, Db } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerRpcOptions } from '@/features/chain/server/server-rpc';
import type { Landed } from '../server/landed';
import { provePaidAsk } from '../server/landed-read';

const readClaimedAsk = vi.hoisted(() => vi.fn());
const markAllowancePaid = vi.hoisted(() => vi.fn());

vi.mock('@voxsol/db', () => ({
  readClaimedAsk,
  markAllowancePaid,
}));

const ROOT = getAddressDecoder().decode(new Uint8Array(32).fill(3));
const SWIG = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const CONTACT = getAddressDecoder().decode(new Uint8Array(32).fill(5));
const USDC = address(TOKENS.USDC.mint);
const DB = {} as Db;
const OPTIONS = {} as ServerRpcOptions;

function claimed(patch: Partial<ClaimedAsk> = {}): ClaimedAsk {
  return {
    id: 'ask',
    kind: 'send',
    from: null,
    to: null,
    token: 'USDC',
    amount: '1',
    unit: 'token',
    contact: CONTACT,
    paid: false,
    wallet: ROOT,
    baseUnits: 1_000_000n,
    claimedAt: new Date(0),
    ...patch,
  };
}

function moved(): Landed {
  return {
    succeeded: true,
    root: ROOT,
    swigWallet: SWIG,
    tokens: [
      { owner: CONTACT, mint: USDC, delta: 1_000_000n },
      { owner: SWIG, mint: USDC, delta: -1_000_000n },
    ],
    sol: [],
    blockTime: 0,
  };
}

describe('marking a claimed signature', () => {
  beforeEach(() => {
    readClaimedAsk.mockReset();
    markAllowancePaid.mockReset();
  });

  it('does not mark when the finalized transaction is not the ask', async () => {
    readClaimedAsk.mockResolvedValue(claimed());
    const read = vi.fn(() => Promise.resolve({ ...moved(), succeeded: false }));
    const proof = await provePaidAsk(DB, 'alice', 'sig', OPTIONS, read);
    expect(proof).toBe('unproven');
    expect(markAllowancePaid).not.toHaveBeenCalled();
  });

  it('does not ask the chain when the ask is already marked', async () => {
    readClaimedAsk.mockResolvedValue(claimed({ paid: true }));
    const read = vi.fn(() => Promise.resolve(moved()));
    const proof = await provePaidAsk(DB, 'alice', 'sig', OPTIONS, read);
    expect(proof).toBe('already');
    expect(read).not.toHaveBeenCalled();
    expect(markAllowancePaid).not.toHaveBeenCalled();
  });

  it('does not mark a signature that landed before the claim', async () => {
    const claimedAt = new Date(1_700_000_000_000);
    readClaimedAsk.mockResolvedValue(claimed({ claimedAt }));
    markAllowancePaid.mockResolvedValue('marked');
    const read = vi.fn(() =>
      Promise.resolve({ ...moved(), blockTime: Math.floor(claimedAt.getTime() / 1000) - 121 }),
    );
    const proof = await provePaidAsk(DB, 'alice', 'sig', OPTIONS, read);
    expect(proof).toBe('unproven');
    expect(markAllowancePaid).not.toHaveBeenCalled();
  });

  it('marks when the finalized transaction is the ask', async () => {
    readClaimedAsk.mockResolvedValue(claimed());
    markAllowancePaid.mockResolvedValue('marked');
    const proof = await provePaidAsk(DB, 'alice', 'sig', OPTIONS, () => Promise.resolve(moved()));
    expect(proof).toBe('marked');
    expect(markAllowancePaid).toHaveBeenCalledWith(DB, 'alice', 'sig');
  });
});
