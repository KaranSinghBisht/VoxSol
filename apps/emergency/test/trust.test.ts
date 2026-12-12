import { generateKeyPairSigner, getAddressEncoder, type Address } from '@solana/kit';
import {
  allowanceId,
  encodeActions,
  findSwigAccounts,
  SWIG_PROGRAM_ADDRESS,
  type SwigAction,
} from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import type { Chain } from '../src/chain/client';
import { en } from '../src/copy/en';
import type { AllowanceRow, Found } from '../src/flow/find';
import { confirmFound, findConfirmed, keepRows, offersStop } from '../src/flow/find';
import { confirmFinalStatus } from '../src/trust/final';
import { asksPublicNode, genesisDecision, MAINNET_GENESIS, namedNodes } from '../src/trust/genesis';
import { PUBLIC_NODE } from '../src/rpc/choose';

function chainOf(hash: string | null, onAccounts?: () => void): Chain {
  const unused = () => Promise.reject(new Error('unused'));
  return {
    genesis: () => Promise.resolve(hash),
    accounts: (addresses) => {
      onAccounts?.();
      return Promise.resolve({ slot: 1n, accounts: addresses.map(() => null) });
    },
    observe: { getAccounts: unused, simulate: unused },
    latestBlockhash: unused,
    rent: () => Promise.resolve(0n),
    send: unused,
    signature: unused,
    finalizedHeight: unused,
  };
}

function found(rows: { config: string; data: number[] }[], unreadable = 0): Found {
  return {
    unreadable,
    rows: rows.map(
      (row) =>
        ({
          config: row.config as Address,
          data: Uint8Array.from(row.data),
          balances: null,
        }) as AllowanceRow,
    ),
  };
}

const encoder = getAddressEncoder();

function le(bytes: number, value: number): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  if (bytes === 2) view.setUint16(0, value, true);
  else view.setUint32(0, value, true);
  return out;
}

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A Swig account discovery will call ours: the derived id, the main wallet as root, and one other role. */
function ownedAllowance(session: Address, ai: Address, id: Uint8Array): Uint8Array {
  const roles: { id: number; authority: Address; actions: readonly SwigAction[] }[] = [
    { id: 0, authority: session, actions: [{ kind: 'all' }] },
    { id: 1, authority: ai, actions: [{ kind: 'all' }] },
  ];
  const header = new Uint8Array(48);
  header[0] = 1;
  header.set(id, 2);
  header.set(le(2, roles.length), 34);
  header.set(le(4, roles.length), 36);
  const parts: Uint8Array[] = [header];
  let cursor = 48;
  for (const role of roles) {
    const authority = new Uint8Array(encoder.encode(role.authority));
    const actions = encodeActions(role.actions);
    const roleSize = 16 + authority.length + actions.length;
    const position = new Uint8Array(16);
    position.set(le(2, 1), 0);
    position.set(le(2, authority.length), 2);
    position.set(le(2, role.actions.length), 4);
    position.set(le(4, role.id), 8);
    position.set(le(4, cursor + roleSize - 48), 12);
    parts.push(position, authority, actions);
    cursor += roleSize;
  }
  return joined(parts);
}

function chainWithAccount(config: Address, account: RawAccount): Chain {
  return {
    ...chainOf(MAINNET_GENESIS),
    accounts: (addresses) =>
      Promise.resolve({
        slot: 1n,
        accounts: addresses.map((address) => (address === config ? account : null)),
      }),
  };
}

describe('one node cannot decide that an allowance is gone', () => {
  it('refuses a genesis hash that is not mainnet before it looks', async () => {
    let looked = false;
    const session = (await generateKeyPairSigner()).address;
    const result = await findConfirmed(
      session,
      chainOf('devnet-genesis', () => {
        looked = true;
      }),
      null,
    );
    expect(result).toEqual({ ok: false, code: 'wrong_network' });
    expect(looked).toBe(false);
    expect(genesisDecision(MAINNET_GENESIS).ok).toBe(true);
    expect(genesisDecision(null)).toEqual({ ok: false, code: 'chain_unavailable' });
  });

  it('does not say none found when PublicNode cannot be reached', async () => {
    let looked = false;
    const session = (await generateKeyPairSigner()).address;
    const result = await findConfirmed(
      session,
      chainOf(MAINNET_GENESIS, () => {
        looked = true;
      }),
      chainOf(null),
    );
    expect(result).toEqual({ ok: false, code: 'unconfirmed' });
    // The chosen node is still read, so its rows can be shown. An empty read stays unconfirmed.
    expect(looked).toBe(true);
  });

  it('shows the chosen row when PublicNode genesis does not answer', async () => {
    const session = (await generateKeyPairSigner()).address;
    const ai = (await generateKeyPairSigner()).address;
    const id = await allowanceId(session, 0);
    const { config } = await findSwigAccounts(id);
    const account: RawAccount = {
      lamports: 1_000_000n,
      programOwner: SWIG_PROGRAM_ADDRESS,
      executable: false,
      data: ownedAllowance(session, ai, id),
    };
    const origin = 'https://rpc.example';
    const result = await findConfirmed(
      session,
      chainWithAccount(config, account),
      chainOf(null),
      origin,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toHaveLength(1);
    expect(offersStop(result.value.rows[0] as AllowanceRow)).toBe(true);
    expect(result.value.soloOrigin).toBe(origin);
  });

  it('does not say none found when PublicNode answers its genesis but not its accounts', async () => {
    const session = (await generateKeyPairSigner()).address;
    const down: Chain = {
      ...chainOf(MAINNET_GENESIS),
      accounts: () => Promise.reject(new Error('PublicNode is down')),
    };
    const result = await findConfirmed(session, chainOf(MAINNET_GENESIS), down);
    expect(result).toEqual({ ok: false, code: 'unconfirmed' });
  });

  it('accepts an empty mainnet read from PublicNode itself', async () => {
    const session = (await generateKeyPairSigner()).address;
    const result = await findConfirmed(session, chainOf(MAINNET_GENESIS), null);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rows).toEqual([]);
  });

  it('refuses when the two reads do not show the same allowance', () => {
    const left = found([{ config: 'Cfg111111111111111111111111111111111111111', data: [1] }]);
    const right = found([{ config: 'Cfg111111111111111111111111111111111111111', data: [2] }]);
    expect(confirmFound(left, right)).toEqual({ ok: false, code: 'unconfirmed' });
    expect(confirmFound(found([]), found([])).ok).toBe(true);
    // The same account and bytes, but less money in one read: still not the same allowance.
    const withMoney = (walletLamports: bigint): Found => {
      const base = found([{ config: 'config-1', data: [1, 2, 3] }]);
      const row = base.rows[0] as AllowanceRow;
      const balances = { walletLamports, wrappedSol: null, tokens: [] };
      return { ...base, rows: [{ ...row, balances } as unknown as AllowanceRow] };
    };
    expect(confirmFound(withMoney(5_000_000n), withMoney(5_000_000n)).ok).toBe(true);
    expect(confirmFound(withMoney(5_000_000n), withMoney(1n))).toEqual({
      ok: false,
      code: 'unconfirmed',
    });
  });

  it('still offers Stop when PublicNode is down, and names the one node', () => {
    const origin = 'https://rpc.example';
    const base = found([{ config: 'Cfg111111111111111111111111111111111111111', data: [1] }]);
    const row = { ...(base.rows[0] as AllowanceRow), roleIds: [0, 1] };
    const withRole: Found = { ...base, rows: [row] };
    const kept = keepRows(withRole, null, origin);
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    const shown = kept.value.rows[0] as AllowanceRow;
    expect(offersStop(shown)).toBe(true);
    expect(kept.value.soloOrigin).toBe(origin);
    expect(en.solo(origin)).toBe(
      `PublicNode could not confirm this; what you see comes from ${origin} alone.`,
    );
  });

  it('still offers Stop when the two reads disagree, and withholds an empty list', () => {
    const origin = 'https://rpc.example';
    const left = found([{ config: 'Cfg111111111111111111111111111111111111111', data: [1] }]);
    const right = found([{ config: 'Cfg111111111111111111111111111111111111111', data: [9] }]);
    const row = { ...(left.rows[0] as AllowanceRow), roleIds: [0, 1] };
    const withRole: Found = { ...left, rows: [row] };
    const kept = keepRows(withRole, right, origin);
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    expect(offersStop(kept.value.rows[0] as AllowanceRow)).toBe(true);
    expect(kept.value.soloOrigin).toBe(origin);
    const agreed = keepRows(withRole, withRole, origin);
    expect(agreed.ok).toBe(true);
    if (agreed.ok) expect(agreed.value.soloOrigin).toBeNull();
    expect(keepRows(found([]), found([]), origin).ok).toBe(true);
    expect(keepRows(found([]), null, origin)).toEqual({ ok: false, code: 'unconfirmed' });
    expect(confirmFound(left, right)).toEqual({ ok: false, code: 'unconfirmed' });
  });

  it('does not call a signature final unless PublicNode says so too', () => {
    const final = { seen: 'finalized' as const, failed: false };
    expect(confirmFinalStatus(final, 'same').ok).toBe(true);
    expect(confirmFinalStatus(final, final).ok).toBe(true);
    expect(confirmFinalStatus(final, null)).toEqual({ ok: false, code: 'unconfirmed' });
    expect(confirmFinalStatus(final, { seen: 'pending' })).toEqual({
      ok: false,
      code: 'unconfirmed',
    });
    expect(confirmFinalStatus({ seen: 'finalized', failed: true }, 'same')).toEqual({
      ok: false,
      code: 'unconfirmed',
    });
  });

  it('names PublicNode alone, and both origins when a second node is asked', () => {
    expect(asksPublicNode(PUBLIC_NODE)).toBe(false);
    expect(asksPublicNode('https://evil.example/')).toBe(true);
    expect(namedNodes(PUBLIC_NODE, null)).toBe('https://solana-rpc.publicnode.com');
    expect(namedNodes('https://evil.example/rpc?key=secret', PUBLIC_NODE)).toBe(
      'https://evil.example and https://solana-rpc.publicnode.com',
    );
  });
});
