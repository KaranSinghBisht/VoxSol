import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionReportsProvider, useSessionReports } from '@/features/auth/session-reports';
import { throwawayWallet } from '@/features/signing/test/checked-send';
import { readySigner } from '@/features/signing/test/ready-signer';
import type { Signer } from '@/features/signing/use-signer';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../contract';
import { useFirstUse } from '../use-first-use';
import { useOnboarding } from '../use-onboarding';

const session = vi.hoisted((): { user: unknown; signer: unknown; identity: string | null } => ({
  user: null,
  signer: null,
  identity: 'aaa.bbb.ccc',
}));
vi.mock('@privy-io/react-auth', () => ({
  getAccessToken: () => Promise.resolve('session-token'),
  getIdentityToken: () => Promise.resolve(session.identity),
  usePrivy: () => ({ user: session.user }),
}));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => session.signer }));

const ASHA = 'did:privy:asha0000000000000000000000';
const RAVI = 'did:privy:ravi0000000000000000000000';
let asked: Asked[];

beforeEach(() => {
  asked = fakeServer();
  session.user = { id: ASHA };
  session.identity = 'aaa.bbb.ccc';
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const inSession = (screen: React.ReactNode) => (
  <SessionReportsProvider userId={ASHA}>{screen}</SessionReportsProvider>
);

describe('useOnboarding', () => {
  const signedInAs = (first: string | undefined) =>
    runHook(
      (userId: string | undefined) => ({
        ...useOnboarding(userId),
        refused: useSessionReports().refusedUserId,
      }),
      first,
      inSession,
    );

  it('asks once per person whether the Terms still need a yes, and forgets the last one’s', async () => {
    const hook = await signedInAs(undefined);
    expect([hook.now().answer, asked.length]).toEqual([null, 0]);
    await hook.render(ASHA);
    await hook.render(ASHA);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ path: '/api/me', authorization: 'Bearer session-token' });
    await hook.act(() => asked[0]?.answer(200, { userId: ASHA, onboarding: 'required' }));
    expect(hook.now().answer).toBe('required');
    await hook.render(RAVI);
    expect(hook.now().answer).toBeNull();
    await hook.act(() => asked[1]?.answer(200, { userId: RAVI, onboarding: 'done' }));
    expect(hook.now().answer).toBe('done');
  });

  it('steps aside at once when the statement was stored here, asking nothing more', async () => {
    const hook = await signedInAs(ASHA);
    await hook.act(() => asked[0]?.answer(200, { userId: ASHA, onboarding: 'required' }));
    await hook.act(() => {
      hook.now().markDone();
    });
    expect([hook.now().answer, asked.length]).toEqual(['done', 1]);
  });

  it('leaves the wallet as it was when the answer never came, and reports a refusal', async () => {
    const failed = await signedInAs(ASHA);
    await failed.act(() => asked[0]?.fail());
    expect(failed.now()).toMatchObject({ answer: null, refused: null });
    const refused = await signedInAs(ASHA);
    await refused.act(() => asked[1]?.answer(401, {}));
    expect(refused.now()).toMatchObject({ answer: null, refused: ASHA });
    await refused.leave();
  });

  it('drops an answer about someone who has since left', async () => {
    const hook = await signedInAs(ASHA);
    await hook.render(RAVI);
    expect(asked[0]?.dropped()).toBe(true);
    await hook.act(() => asked[0]?.answer(200, { userId: ASHA, onboarding: 'done' }));
    expect(hook.now().answer).toBeNull();
  });
});

describe('useFirstUse', () => {
  async function ticked(over: Partial<Signer> = {}) {
    const wallet = await throwawayWallet();
    const signer = readySigner(wallet, over);
    session.signer = signer;
    const done = vi.fn();
    const hook = await runHook(() => useFirstUse(done), undefined, inSession);
    await hook.act(() => {
      for (const box of ['age', 'terms', 'privacy'] as const) {
        expect(hook.now().canConfirm).toBe(false);
        hook.now().dispatch({ type: 'tick', box, ticked: true });
      }
    });
    return { wallet, signer, done, hook };
  }

  it('signs today’s Terms for this account, and is done only once they are stored', async () => {
    const { wallet, signer, done, hook } = await ticked();
    expect(hook.now()).toMatchObject({ canConfirm: true, signerStatus: 'ready' });
    await hook.act(() => {
      hook.now().confirm();
    });
    await hook.until(() => asked.length > 0);
    expect([signer.asked, hook.now().state.phase, done.mock.calls.length]).toEqual([
      1,
      'saving',
      0,
    ]);
    expect(asked[0]).toMatchObject({
      method: 'POST',
      path: '/api/onboarding',
      authorization: 'Bearer session-token',
      body: {
        wallet: wallet.address,
        userId: ASHA,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        identityToken: 'aaa.bbb.ccc',
      },
    });
    await hook.act(() => asked[0]?.answer(200, { onboarding: 'done' }));
    expect([hook.now().state.phase, done.mock.calls.length]).toEqual(['done', 1]);
  });

  it('signs nothing with a box unticked, or a wallet that cannot sign', async () => {
    const { signer, hook } = await ticked();
    await hook.act(() => {
      hook.now().dispatch({ type: 'tick', box: 'terms', ticked: false });
    });
    await hook.act(() => {
      hook.now().confirm();
    });
    const locked = await ticked({ status: 'no-mfa' });
    expect(locked.hook.now().canConfirm).toBe(false);
    await locked.hook.act(() => {
      locked.hook.now().confirm();
    });
    expect([signer.asked, locked.signer.asked, asked.length]).toEqual([0, 0, 0]);
  });

  it('says why when the server refused, still ticked, and lets the person try again', async () => {
    const { signer, done, hook } = await ticked();
    await hook.act(() => {
      hook.now().confirm();
    });
    await hook.until(() => asked.length > 0);
    await hook.act(() => asked[0]?.answer(422, { error: 'stale_signature' }));
    expect(hook.now()).toMatchObject({
      canConfirm: true,
      state: { phase: 'ticking', problem: { step: 'save', problem: 'clock' } },
    });
    await hook.act(() => {
      hook.now().confirm();
    });
    await hook.until(() => asked.length > 1);
    expect([signer.asked, asked.length, done.mock.calls.length]).toEqual([2, 2, 0]);
  });

  it('sends nothing without Privy’s word on whose wallet it is', async () => {
    session.identity = null;
    const { hook } = await ticked();
    await hook.act(() => {
      hook.now().confirm();
    });
    await hook.until(({ state }) => state.phase === 'ticking');
    expect(hook.now().state).toMatchObject({ problem: { step: 'save', problem: 'identity' } });
    expect(asked).toHaveLength(0);
  });
});
