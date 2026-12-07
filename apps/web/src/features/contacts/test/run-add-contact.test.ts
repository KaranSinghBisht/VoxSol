import { signBytes } from '@solana/kit';
import { buildSignedMessage, type ContactRecord } from '@voxsol/solana/message';
import { describe, expect, it, vi } from 'vitest';
import { ok, type ApiOutcome } from '@/features/auth/api-outcome';
import type { MessageSignature, Signed } from '@/features/signing/sign-steps';
import type { AddContactEvent } from '../add-contact-flow';
import type { SaveContactAnswer } from '../contacts-api';
import { AddContactRequest } from '../contract';
import { runAddContact } from '../run-add-contact';
import { verifyContacts } from '../verify-contacts';
import { addressOf, throwawayWallet, type TestWallet } from './helpers';

const FRIEND = addressOf(7);
const NOW = new Date('2026-12-07T10:15:30.000Z');

function setup(wallet: TestWallet, answer: ApiOutcome<SaveContactAnswer>) {
  const events: AddContactEvent[] = [];
  const sign = vi.fn(async (record: ContactRecord): Promise<Signed<MessageSignature>> => {
    const built = buildSignedMessage(record);
    if (!built.ok) throw new Error(built.problem);
    const signature = Uint8Array.from(await signBytes(wallet.keys.privateKey, built.value));
    return { ok: true, value: { bytes: built.value, signature }, timing: { mfaMs: 1, signMs: 1 } };
  });
  const save = vi.fn<(request: AddContactRequest) => Promise<ApiOutcome<SaveContactAnswer>>>(() =>
    Promise.resolve(answer),
  );
  const deps = {
    sign,
    save,
    now: () => NOW,
    dispatch: (event: AddContactEvent) => events.push(event),
  };
  return { deps, events, sign, save };
}

describe('runAddContact', () => {
  it('signs the record for the session’s wallet and posts what the server can verify', async () => {
    const wallet = await throwawayWallet();
    const { deps, events, save } = setup(wallet, ok('saved'));
    await runAddContact(deps, wallet.address, { name: 'Mummy', address: FRIEND });
    expect(events).toEqual([{ type: 'signed' }, { type: 'saved' }]);
    const request = AddContactRequest.parse(save.mock.calls[0]?.[0]);
    expect(request).toMatchObject({
      name: 'Mummy',
      address: FRIEND,
      wallet: wallet.address,
      signedAt: '2026-12-07T10:15:30.000Z',
    });
    // What the server stores comes back usable after the browser verifies it again.
    const stored = { id: 'c1', ...request };
    const [view] = await verifyContacts([stored], wallet.address);
    expect(view?.status).toBe('usable');
  });

  it('posts nothing when signing fails', async () => {
    const wallet = await throwawayWallet();
    const { deps, events, save } = setup(wallet, ok('saved'));
    const refused = {
      ...deps,
      sign: () => Promise.resolve({ ok: false, failure: 'cancelled' } as const),
    };
    await runAddContact(refused, wallet.address, { name: 'Mummy', address: FRIEND });
    expect(events).toEqual([{ type: 'sign_failed', failure: 'cancelled' }]);
    expect(save).not.toHaveBeenCalled();
  });

  it('passes on why the server refused it', async () => {
    const wallet = await throwawayWallet();
    const { deps, events } = setup(wallet, ok('name_taken'));
    await runAddContact(deps, wallet.address, { name: 'Mummy', address: FRIEND });
    expect(events).toEqual([{ type: 'signed' }, { type: 'save_failed', problem: 'name_taken' }]);
  });
});
