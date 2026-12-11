import { generateKeyPairSigner, type KeyPairSigner } from '@solana/kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { gateStop } from '@/features/allowance/gate';
import { SEND_WITHIN_MS, SIGN_PERMIT_WITHIN_MS } from '@/features/allowance/gate/constants';
import { allowanceJournal } from '@/features/allowance/gate/journal';
import {
  consumePermit,
  permitIsFor,
  readSignedPermit,
  type AllowancePermit,
} from '@/features/allowance/gate/permit';
import { submitAllowance } from '@/features/allowance/gate/submit';
import {
  addForeignRole,
  chainOf,
  factsOf,
  rootWorld,
  type ExitWorld,
} from '@/features/allowance/test/exit-world';
import { memoryDatabase } from '@/features/allowance/test/memory';
import { signAllowance } from '../sign-allowance';
import type { SigningDeps } from '../sign-steps';
import { signLikePrivy, throwawayWallet } from './checked-send';

const NOW = 1_000;
/** The gate's clock. Each test starts it at NOW. */
let clock = NOW;

/** The permit `latest` used to return when a caller omitted it. */
function keep(permit: AllowancePermit): () => Promise<AllowancePermit> {
  return () => Promise.resolve(permit);
}

function deps(
  main: KeyPairSigner,
  promptMfa?: () => Promise<void>,
  sign?: (bytes: Uint8Array) => Promise<Uint8Array>,
): SigningDeps {
  return {
    signer: {
      wallet: main.address,
      mfaEnrolled: true,
      promptMfa: promptMfa ?? (() => Promise.resolve()),
      cancelMfa: () => undefined,
      signMessage: () => Promise.resolve(new Uint8Array()),
      signTransaction: sign ?? ((bytes) => signLikePrivy(bytes, main.keyPair, main.address)),
    },
    supported: true,
    // Its own clock, which times the steps and nothing else.
    now: () => -1,
  };
}

async function fresh(world: ExitWorld): Promise<AllowancePermit> {
  await addForeignRole(world);
  const chain = chainOf(world);
  clock = NOW;
  const gated = await gateStop(() => factsOf(world), { chain, now: () => clock });
  expect(gated.ok, chain.lastFailure()).toBe(true);
  if (!gated.ok) throw new Error(gated.code);
  return gated.permit;
}

let world: ExitWorld | undefined;

function current(): ExitWorld {
  if (world === undefined) throw new Error('the allowance was not created');
  return world;
}

describe('signing an allowance permit', () => {
  beforeAll(async () => {
    world = await rootWorld();
  });

  it('opens the passkey from the tap, and takes the permit once it has been given', async () => {
    const permit = await fresh(current());
    const main = current().main;
    let prompted = false;
    const pending = signAllowance(
      deps(main, () => {
        prompted = true;
        expect(permitIsFor(permit, main.address)).toBe(true);
        return Promise.resolve();
      }),
      permit,
      keep(permit),
    );
    expect(prompted).toBe(true);
    const signed = await pending;
    expect(signed.ok && signed.value.permit).toBe(permit);
    expect(permitIsFor(permit, main.address)).toBe(false);
  });

  it('opens no passkey for a handmade permit, another wallet’s, or one already taken', async () => {
    const permit = await fresh(current());
    const main = current().main;
    const other = await generateKeyPairSigner();
    let prompts = 0;
    const prompt = () => {
      prompts += 1;
      return Promise.resolve();
    };
    const refused = { ok: false, failure: 'not_checked' };
    const handmade = { summary: permit.summary };
    expect(await signAllowance(deps(main, prompt), handmade, () => Promise.resolve(null))).toEqual(
      refused,
    );
    expect(await signAllowance(deps(other, prompt), permit, () => Promise.resolve(null))).toEqual(
      refused,
    );
    expect(prompts).toBe(0);
    expect((await signAllowance(deps(main, prompt), permit, keep(permit))).ok).toBe(true);
    expect(await signAllowance(deps(main, prompt), permit, keep(permit))).toEqual(refused);
    expect(prompts).toBe(1);
  });

  it('leaves a handmade permit, the wrong wallet, and an old permit untaken', async () => {
    const permit = await fresh(current());
    const main = current().main.address;
    const handmade = { summary: permit.summary };
    expect(consumePermit(handmade, main)).toBe(false);
    const other = (await throwawayWallet()).address;
    expect(consumePermit(permit, other)).toBe(false);
    clock = NOW + SIGN_PERMIT_WITHIN_MS + 1;
    expect(consumePermit(permit, main)).toBe(false);
    clock = NOW + SIGN_PERMIT_WITHIN_MS;
    expect(consumePermit(permit, main)).toBe(true);
    expect(consumePermit(permit, main)).toBe(false);
  });

  it('can be tapped again when the passkey prompt was dismissed', async () => {
    const permit = await fresh(current());
    const main = current().main;
    const dismissed = await signAllowance(
      deps(main, () =>
        Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' })),
      ),
      permit,
      keep(permit),
    );
    expect(dismissed).toMatchObject({ ok: false, failure: 'cancelled' });
    expect((await signAllowance(deps(main), permit, keep(permit))).ok).toBe(true);
  });

  it('signs the permit handed over after the passkey, and says which that was', async () => {
    const shown = await fresh(current());
    const main = current().main;
    let newer: AllowancePermit | undefined;
    const signed = await signAllowance(deps(main), shown, async () => {
      newer = await fresh(current());
      return newer;
    });
    if (!signed.ok) throw new Error(signed.failure);
    expect(signed.value.permit).toBe(newer);
    expect(permitIsFor(shown, main.address)).toBe(true);
    expect(await readSignedPermit(shown, signed.value.bytes)).toBeNull();
  });

  it('signs nothing when no permit is handed over, or one that is too old or already taken', async () => {
    const permit = await fresh(current());
    const main = current().main;
    let asked = 0;
    const counting = deps(main, undefined, (bytes) => {
      asked += 1;
      return signLikePrivy(bytes, main.keyPair, main.address);
    });
    expect(await signAllowance(counting, permit, () => Promise.resolve(null))).toEqual({
      ok: false,
      failure: 'withheld',
    });
    // The signer's own clock says otherwise (deps, above): it times the steps and nothing else.
    clock = NOW + SIGN_PERMIT_WITHIN_MS + 1;
    expect(await signAllowance(counting, permit, keep(permit))).toEqual({
      ok: false,
      failure: 'not_checked',
    });
    expect(asked).toBe(0);
    const taken = await fresh(current());
    const next = await fresh(current());
    expect((await signAllowance(deps(main), taken, keep(taken))).ok).toBe(true);
    expect(await signAllowance(counting, next, () => Promise.resolve(taken))).toEqual({
      ok: false,
      failure: 'not_checked',
    });
    expect(asked).toBe(0);
  });

  it('refuses bytes that are not the message that was approved', async () => {
    const permit = await fresh(current());
    const main = current().main;
    const flipped = await signAllowance(
      deps(main, undefined, async (bytes) => {
        const signed = await signLikePrivy(bytes, main.keyPair, main.address);
        const copy = Uint8Array.from(signed);
        const last = copy.length - 1;
        const byte = copy[last];
        if (byte === undefined) throw new Error('empty transaction');
        copy[last] = byte ^ 0xff;
        return copy;
      }),
      permit,
      keep(permit),
    );
    expect(flipped).toMatchObject({ ok: false, failure: 'changed_after_signing' });
  });

  it('refuses a second signature slot', async () => {
    const permit = await fresh(current());
    const main = current().main;
    const extra = await signAllowance(
      deps(main, undefined, async (bytes) => {
        const signed = await signLikePrivy(bytes, main.keyPair, main.address);
        if (signed[0] !== 1) throw new Error(`signature count ${String(signed[0])}`);
        const out = new Uint8Array(signed.length + 64);
        out[0] = 2;
        out.set(signed.subarray(1, 65), 1);
        out.set(new Uint8Array(64).fill(9), 65);
        out.set(signed.subarray(65), 129);
        return out;
      }),
      permit,
      keep(permit),
    );
    expect(extra).toMatchObject({ ok: false, failure: 'changed_after_signing' });
  });

  it('sends a signature until the transaction is all but dead, and not after', async () => {
    const permit = await fresh(current());
    const owned = current();
    const signed = await signAllowance(deps(owned.main), permit, keep(permit));
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    const chain = chainOf(owned);
    let sends = 0;
    const watched = {
      ...chain,
      sendTransaction: (encoded: string) => {
        sends += 1;
        return chain.sendTransaction(encoded);
      },
    };
    const journal = allowanceJournal(() => memoryDatabase().factory);
    clock = NOW + SEND_WITHIN_MS + 1;
    const late = await submitAllowance({
      permit,
      signed: signed.value.bytes,
      userId: 'user',
      chain: watched,
      journal,
      delay: () => new Promise(() => undefined),
    });
    expect(late).toEqual({ ok: false, code: 'stale' });
    expect(sends).toBe(0);
    clock = NOW + SEND_WITHIN_MS;
    const sent = await submitAllowance({
      permit,
      signed: signed.value.bytes,
      userId: 'user',
      chain: watched,
      journal,
      delay: () => new Promise(() => undefined),
    });
    expect(sent.ok, chain.lastFailure()).toBe(true);
    expect(sends).toBe(1);
  });
});
