import { generateKeyPairSigner, getAddressEncoder, type Address } from '@solana/kit';
import { encodeActions, readAllowance, type SwigAction } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { configUnchanged } from '../src/check/config';
import { en } from '../src/copy/en';
import { hi } from '../src/copy/hi';
import { finalPhase } from '../src/page/final';
import { blankModel, busy } from '../src/page/model';
import { offersAgain, statusText } from '../src/view/render';
import { applyAlongsideFind, findsWhileFollowing, lookAgain } from '../src/page/again';
import { pageIsFramed } from '../src/page/frame';
import { applyLanguage } from '../src/page/lang';
import { canListWallet, walletButtonLabel } from '../src/wallet/session';

const encoder = getAddressEncoder();
const LIMIT = 100n;

function writeU16(out: Uint8Array, at: number, value: number): void {
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint16(at, value, true);
}

function writeU32(out: Uint8Array, at: number, value: number): void {
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(at, value, true);
}

function roleChunk(
  id: number,
  authority: Address,
  actions: readonly SwigAction[],
  fromHeader: number,
): Uint8Array {
  const encoded = encodeActions(actions);
  const size = 16 + 32 + encoded.length;
  const chunk = new Uint8Array(size);
  writeU16(chunk, 0, 1);
  writeU16(chunk, 2, 32);
  writeU16(chunk, 4, actions.length);
  writeU16(chunk, 6, 0);
  writeU32(chunk, 8, id);
  writeU32(chunk, 12, fromHeader + size);
  chunk.set(encoder.encode(authority), 16);
  chunk.set(encoded, 48);
  return chunk;
}

function allowanceAccount(input: {
  root: Address;
  ai: Address;
  claimer: Address;
  includeAi: boolean;
  extra: boolean;
  current: bigint;
}): Uint8Array {
  const parts = [roleChunk(0, input.root, [{ kind: 'all' }], 0)];
  let from = parts[0]?.length ?? 0;
  if (input.includeAi) {
    const aiRole = roleChunk(
      1,
      input.ai,
      [{ kind: 'tokenRecurringLimit', mint: input.ai, amount: LIMIT, window: 1_000n }],
      from,
    );
    parts.push(aiRole);
    from += aiRole.length;
  }
  if (input.extra) {
    parts.push(roleChunk(2, input.ai, [{ kind: 'all' }], from));
  }
  const roles = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    roles.set(part, at);
    at += part.length;
  }
  const tail = new Uint8Array(40);
  tail[0] = 1;
  writeU16(tail, 2, 32);
  tail.set(encoder.encode(input.claimer), 8);
  const bytes = new Uint8Array(48 + roles.length + tail.length);
  bytes[0] = 1;
  writeU16(bytes, 34, parts.length);
  writeU32(bytes, 36, parts.length);
  bytes.set(roles, 48);
  bytes.set(tail, 48 + roles.length);
  if (input.includeAi) {
    const currentAt = 48 + (parts[0]?.length ?? 0) + 16 + 32 + 8 + 32 + 8 + 8;
    new DataView(bytes.buffer).setBigUint64(currentAt, input.current, true);
  }
  return bytes;
}

const CONNECT = { 'standard:connect': {} };
const SIGN = { ...CONNECT, 'solana:signTransaction': {} };
const SEND = { ...CONNECT, 'solana:signAndSendTransaction': {} };

describe('the page frame, language, and wallet list', () => {
  it('lets Stop through when only a spend counter moved', async () => {
    const root = (await generateKeyPairSigner()).address;
    const ai = (await generateKeyPairSigner()).address;
    const claimer = (await generateKeyPairSigner()).address;
    const common = { root, ai, claimer, includeAi: true, extra: false };
    const before = allowanceAccount({ ...common, current: LIMIT });
    const spent = allowanceAccount({ ...common, current: LIMIT - 1n });
    const readBefore = readAllowance(before, 0n);
    const readSpent = readAllowance(spent, 0n);
    expect(readBefore.roles.map((role) => role.id)).toEqual([0, 1]);
    expect(readBefore.root).toBe(root);
    expect(readBefore.rentClaimer).toBe(claimer);
    expect(readBefore.roles[1]?.tokens[0]?.window?.spent).toBe(0n);
    expect(readSpent.roles[1]?.tokens[0]?.window?.spent).toBe(1n);
    expect(configUnchanged(spent, before).ok).toBe(true);

    const dropped = allowanceAccount({ ...common, includeAi: false, current: LIMIT });
    expect(readAllowance(dropped, 0n).roles.map((role) => role.id)).toEqual([0]);
    expect(configUnchanged(dropped, before)).toEqual({ ok: false, code: 'config_changed' });
    const added = allowanceAccount({ ...common, extra: true, current: LIMIT });
    expect(readAllowance(added, 0n).roles.map((role) => role.id)).toEqual([0, 1, 2]);
    expect(configUnchanged(added, before)).toEqual({ ok: false, code: 'config_changed' });

    const newRoot = before.slice();
    const rootAt = 48 + 16;
    newRoot[rootAt + 31] = (newRoot[rootAt + 31] ?? 0) ^ 0xff;
    expect(readAllowance(newRoot, 0n).root).not.toBe(root);
    expect(configUnchanged(newRoot, before)).toEqual({ ok: false, code: 'config_changed' });

    const newClaimer = before.slice();
    const last = newClaimer.length - 1;
    newClaimer[last] = (newClaimer[last] ?? 0) ^ 0xff;
    expect(readAllowance(newClaimer, 0n).rentClaimer).not.toBe(claimer);
    expect(configUnchanged(newClaimer, before)).toEqual({ ok: false, code: 'config_changed' });

    const garbage = Uint8Array.of(1, 2, 3);
    expect(configUnchanged(garbage, garbage)).toEqual({ ok: false, code: 'config_changed' });
    expect(configUnchanged(garbage, Uint8Array.of(1, 2, 4))).toEqual({
      ok: false,
      code: 'config_changed',
    });
  });

  it('keeps a signature on screen while it is being followed', () => {
    const followed = { kind: 'following' as const, ready: {} as never, signature: 'sig' };
    expect(lookAgain(followed)).toBe('keep');
    expect(findsWhileFollowing(followed)).toBe(true);
    expect(findsWhileFollowing({ kind: 'idle' })).toBe(false);
    expect(
      lookAgain({ kind: 'settled', operation: 'stop', signature: 'sig', verdict: 'final' }),
    ).toBe('search');
    expect(lookAgain({ kind: 'idle' })).toBe('search');
    const rows = { rows: [], unreadable: 0 };
    const next = applyAlongsideFind(
      { found: null, node: 'old', phase: followed },
      { found: rows, node: 'https://rpc.example' },
      'sig',
    );
    expect(next.phase).toEqual(followed);
    expect(next.node).toBe('https://rpc.example');
    expect(next.found).toEqual(rows);
    const refused = applyAlongsideFind(
      { found: null, node: 'old', phase: followed },
      { code: 'rpc_rejected' },
      'sig',
    );
    expect(refused.phase).toEqual(followed);
    expect(refused.node).toBe('old');
    const settled = {
      kind: 'settled' as const,
      operation: 'stop' as const,
      signature: 'sig',
      verdict: 'final' as const,
    };
    const left = applyAlongsideFind(
      { found: null, node: 'old', phase: settled },
      { found: rows, node: 'https://rpc.example' },
      'sig',
    );
    expect(left.phase).toEqual(settled);
    expect(left.node).toBe('old');
  });

  it('keeps the signature when only the chosen node confirmed the final', () => {
    const node = 'https://rpc.example';
    const signature = 'sig';
    const phase = finalPhase(
      { ok: false, code: 'unconfirmed' },
      { operation: 'stop', origin: node },
      signature,
    );
    expect(phase).toEqual({ kind: 'refused', code: 'unconfirmed', signature, node });
    const line =
      'Final on https://rpc.example alone. A second check could not confirm it. Signature sig. Treat the allowance as on.';
    expect(statusText({ ...blankModel(), phase })).toBe(line);
    expect(en.finalAlone(node, signature)).toBe(line);
    expect(hi.finalAlone(node, signature)).toContain(node);
    expect(hi.finalAlone(node, signature)).toContain(signature);
    expect(hi.finalAlone(node, signature)).toContain('कृपया आप');
    expect(busy(phase)).toBe(false);
    expect(offersAgain(phase)).toBe(true);
    const plain = { ...blankModel(), phase: { kind: 'refused' as const, code: 'unconfirmed' } };
    expect(statusText(plain)).toBe(en.refusal('unconfirmed'));
    expect(statusText(plain)).not.toContain(signature);
    expect(
      finalPhase({ ok: true, value: null }, { operation: 'home', origin: node }, signature),
    ).toEqual({
      kind: 'settled',
      operation: 'home',
      signature,
      verdict: 'final',
    });
  });

  it('treats another window, and a hidden top window, as a frame', () => {
    const self = {};
    expect(pageIsFramed(() => self, self)).toBe(false);
    expect(pageIsFramed(() => ({}), self)).toBe(true);
    expect(
      pageIsFramed(() => {
        throw new Error('cross-origin');
      }, self),
    ).toBe(true);
  });

  it('sets the document language from the language the page is showing', () => {
    const root = { lang: 'en' };
    applyLanguage('hi', root);
    expect(root.lang).toBe('hi');
    applyLanguage('en', root);
    expect(root.lang).toBe('en');
  });

  it('lists only a mainnet wallet that can connect and sign', () => {
    expect(canListWallet({ chains: ['eip155:1'], features: SEND })).toBe(false);
    expect(canListWallet({ chains: ['solana:mainnet'], features: CONNECT })).toBe(false);
    // A wallet that can sign but not connect never hands over an account to sign for.
    const signOnly = { 'solana:signTransaction': {}, 'solana:signAndSendTransaction': {} };
    expect(canListWallet({ chains: ['solana:mainnet'], features: signOnly })).toBe(false);
    expect(canListWallet({ chains: ['solana:mainnet'], features: SIGN })).toBe(true);
    expect(canListWallet({ chains: ['solana:mainnet'], features: SEND })).toBe(true);
    expect(canListWallet({ chains: 'solana:mainnet', features: SEND })).toBe(false);
    expect(canListWallet({ chains: ['solana:mainnet'], features: null })).toBe(false);
  });

  it('tells two wallets with the same name apart on the button', () => {
    const first = { name: 'MetaMask', features: SEND };
    const second = { name: 'MetaMask', features: SIGN };
    const phantom = { name: 'Phantom', features: SEND };
    const listed = [first, second, phantom];
    expect(walletButtonLabel(phantom, listed)).toBe('Phantom');
    expect(walletButtonLabel(first, listed)).not.toBe(walletButtonLabel(second, listed));
    expect(walletButtonLabel(first, listed)).toContain('MetaMask');
    expect(walletButtonLabel(second, listed)).toContain('MetaMask');
  });
});
