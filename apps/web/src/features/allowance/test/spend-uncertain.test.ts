import { readFileSync, existsSync } from 'node:fs';
import { signBytes, type KeyPairSigner } from '@solana/kit';
import { readAllowance } from '@voxsol/allowance';
import { DOLLAR, setUpBeta, USDC, type Beta } from '@voxsol/allowance/testing';
import { describe, expect, it } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { callRpc, type ChainResult } from '@/features/chain/json-rpc';
import { readBalances } from '../balances';
import type { DeviceKeySigner } from '../device/status';
import { allowanceJournal, gatePay, sameSpend, submitSpend, type SpendDeps } from '../gate';
import { CLAIM_DEADLINE_MS, JOURNAL_WAIT_MS, SEND_WITHIN_MS } from '../gate/constants';
import type { SpendLoaded } from '../gate/spend-types';
import { settleSignature } from '../spend/offer-send';
import { signDevice } from '@/features/signing/sign-device';
import { memoryDatabase, memoryLocks } from './memory';
import { accountAt, spendChainOf } from './spend-chain';

const NOW = 1_700_000_000_000;

async function loadSpend(beta: Beta): Promise<SpendLoaded> {
  const config = beta.plan.accounts.config;
  const account = accountAt(beta.svm, config);
  const device = accountAt(beta.svm, beta.device.address);
  if (account === null || device === null) throw new Error('allowance missing');
  const slot = beta.svm.getClock().slot;
  const balances = await readBalances(config, beta.main.address, {
    account: (at) => Promise.resolve(accountAt(beta.svm, at)),
    accounts: (addresses) =>
      Promise.resolve({
        slot: beta.svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(beta.svm, at)),
      }),
    rentExemption: (length) =>
      Promise.resolve(beta.svm.minimumBalanceForRentExemption(BigInt(length))),
  });
  if (!balances.ok) throw new Error('balances');
  return {
    config,
    bytes: account.data,
    slot,
    view: readAllowance(account.data, slot),
    balances: balances.balances,
    pin: { ok: true, slot },
    preset: beta.plan.preset,
    feeLamports: device.lamports,
    device: beta.device.address,
    session: beta.main.address,
  };
}

function opened(
  beta: Beta,
  load: () => Promise<SpendLoaded | null> = () => loadSpend(beta),
  now: () => number = () => NOW,
) {
  const chain = spendChainOf(beta.svm);
  const journal = allowanceJournal(() => memoryDatabase().factory);
  const deps: SpendDeps = { userId: 'user', journal, now, chain, load };
  return { chain, journal, deps };
}

function payAsk(beta: Beta, amount: bigint) {
  const contact = beta.contacts[0];
  if (contact === undefined) throw new Error('no contact');
  return { contact: contact.owner.address, mint: USDC, amount, at: contact.usdc };
}

function deviceSigner(device: KeyPairSigner): DeviceKeySigner {
  return {
    address: device.address,
    signTransactions: (transactions) =>
      Promise.all(
        transactions.map(async (transaction) => ({
          [device.address]: await signBytes(device.keyPair.privateKey, transaction.messageBytes),
        })),
      ),
  };
}

async function signedPay(now: () => number = () => NOW) {
  const beta = await setUpBeta();
  const { chain, journal, deps } = opened(beta, () => loadSpend(beta), now);
  const ask = payAsk(beta, DOLLAR);
  const first = await gatePay(deps, ask);
  if (!first.ok) throw new Error(chain.lastFailure());
  const signed = await signDevice(
    deviceSigner(beta.device),
    first.permit,
    async () => {
      const again = await gatePay(deps, ask);
      if (!again.ok || !sameSpend(again.permit.summary, first.permit.summary)) return null;
      return again.permit;
    },
    deps.now,
  );
  if (!signed.ok) throw new Error('sign');
  return { chain, journal, permit: signed.value.permit, bytes: signed.value.bytes };
}

/** The three shapes `sendTransaction` returns when the node may already have the bytes. */
async function produced(kind: 'unreachable' | 'http' | 'processed'): Promise<ChainResult<string>> {
  const fetchImpl: typeof fetch = () => {
    if (kind === 'unreachable') return Promise.reject(new Error('timed out'));
    if (kind === 'http') return Promise.resolve(new Response('down', { status: 500 }));
    return Promise.resolve(
      Response.json({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32002, message: 'Transaction already processed' },
      }),
    );
  };
  return callRpc(
    ['https://rpc.test'],
    'sendTransaction',
    ['wire', { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' }],
    { fetch: fetchImpl, pause: () => Promise.resolve() },
  );
}

function neverChain(lifeBound: bigint): BrowserChain {
  const chain = {
    getSignatureStatus: () =>
      Promise.resolve({
        ok: true as const,
        value: { value: { state: 'not_found' as const }, contextSlot: 5n, source: 'node' },
      }),
    getFinalizedPoint: () =>
      Promise.resolve({
        ok: true as const,
        value: { value: { height: lifeBound + 1n }, contextSlot: 5n, source: 'node' },
      }),
    historyWindow: () => 10_000n,
  };
  return chain as unknown as BrowserChain;
}

const hang = (): Promise<void> => new Promise<void>(() => undefined);

describe('a send the node may already have', () => {
  it('does not claim when the journal write fails, and does not send', async () => {
    const ready = await signedPay();
    let sends = 0;
    let claims = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: {
        ...ready.chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'nope' });
        },
      },
      journal: {
        get: (userId) => ready.journal.get(userId),
        put: () => Promise.reject(new Error('down')),
        remove: (signature) => ready.journal.remove(signature),
      },
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
    });
    expect(sent).toEqual({ ok: false, code: 'journal_failed' });
    expect(claims).toBe(0);
    expect(sends).toBe(0);
  });

  it('drops the journal row when the claim answers with a refusal, and sends nothing', async () => {
    const ready = await signedPay();
    const order: string[] = [];
    let sends = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: {
        ...ready.chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'nope' });
        },
      },
      journal: {
        get: (userId) => ready.journal.get(userId),
        put: (entry) => {
          order.push('put');
          return ready.journal.put(entry);
        },
        remove: (signature) => {
          order.push('remove');
          return ready.journal.remove(signature);
        },
      },
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => {
        order.push('claim');
        return Promise.resolve('refused');
      },
    });
    expect(sent).toEqual({ ok: false, code: 'request_gone' });
    expect(order).toEqual(['put', 'claim', 'remove']);
    expect(sends).toBe(0);
    expect((await ready.journal.get('user')).status).toBe('empty');
  });

  it('keeps the row when the claim answer is lost, sends nothing, and releases nothing', async () => {
    const ready = await signedPay();
    let sends = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: {
        ...ready.chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'nope' });
        },
      },
      journal: ready.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => Promise.resolve('lost'),
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.accepted).toBe(false);
    expect(sent.rejected).toBe(false);
    expect(sends).toBe(0);
    expect((await ready.journal.get('user')).status).not.toBe('empty');
    const again = await submitSpend(memoryLocks(), {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: ready.chain,
      journal: ready.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => Promise.resolve('claimed'),
    });
    expect(again).toEqual({ ok: false, code: 'unresolved_journal' });
    const followed = await settleSignature(
      neverChain(sent.sent.lifeBound),
      ready.journal,
      sent.sent,
      new AbortController().signal,
    );
    expect(followed).toBe('cannot_tell');
    expect((await ready.journal.get('user')).status).toBe('empty');
  });

  it.each([
    ['unreachable', 'unreachable'],
    ['a 5xx', 'http'],
    ['already processed', 'processed'],
  ] as const)(
    'follows a sendTransaction that came back %s and refuses a second payment',
    async (_label, kind) => {
      const ready = await signedPay();
      const posted = await produced(kind);
      expect(posted.ok).toBe(false);
      if (posted.ok) return;
      expect(posted.failure).toBe(kind === 'unreachable' ? 'unreachable' : 'refused');
      let sends = 0;
      let claims = 0;
      const sent = await submitSpend(memoryLocks(), {
        permit: ready.permit,
        signed: ready.bytes,
        userId: 'user',
        chain: {
          ...ready.chain,
          sendTransaction: () => {
            sends += 1;
            return Promise.resolve(posted);
          },
        },
        journal: ready.journal,
        delay: hang,
        deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
        claim: () => {
          claims += 1;
          return Promise.resolve('claimed');
        },
      });
      expect(sent.ok).toBe(true);
      if (!sent.ok) return;
      expect(sent.accepted).toBe(false);
      expect(sent.rejected).toBe(false);
      expect(sends).toBe(1);
      expect(claims).toBe(1);
      expect((await ready.journal.get('user')).status).not.toBe('empty');
      const again = await submitSpend(memoryLocks(), {
        permit: ready.permit,
        signed: ready.bytes,
        userId: 'user',
        chain: ready.chain,
        journal: ready.journal,
        delay: hang,
        deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
        claim: () => {
          claims += 1;
          return Promise.resolve('claimed');
        },
      });
      expect(again).toEqual({ ok: false, code: 'unresolved_journal' });
      expect(claims).toBe(1);
      const followed = await settleSignature(
        neverChain(sent.sent.lifeBound),
        ready.journal,
        sent.sent,
        new AbortController().signal,
      );
      expect(followed).toBe('cannot_tell');
      const words = JSON.parse(
        readFileSync(new URL('../../../../messages/en.json', import.meta.url), 'utf8'),
      ) as { Allowance: { spend: { cannotTellPay: string; notSent: string } } };
      expect(words.Allowance.spend.cannotTellPay).toContain('We cannot tell yet');
      expect(words.Allowance.spend.notSent).toBe('Nothing was sent.');
      expect((await ready.journal.get('user')).status).toBe('empty');
    },
  );

  it('keeps the row when the claim throws, and sends nothing', async () => {
    const ready = await signedPay();
    let sends = 0;
    const sent = await submitSpend(memoryLocks(), {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: {
        ...ready.chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'nope' });
        },
      },
      journal: ready.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => Promise.reject(new Error('claim broke')),
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.accepted).toBe(false);
    expect(sent.rejected).toBe(false);
    expect(sends).toBe(0);
    expect((await ready.journal.get('user')).status).not.toBe('empty');
  });

  it('gives request_gone when a refused claim delete never answers, and the lock is free', async () => {
    const ready = await signedPay();
    let wrote = false;
    const delay = () => (wrote ? Promise.resolve() : new Promise<void>(() => undefined));
    const journal = {
      get: (userId: string) => ready.journal.get(userId),
      put: (entry: Parameters<typeof ready.journal.put>[0]) =>
        ready.journal.put(entry).then(() => {
          wrote = true;
        }),
      remove: () => new Promise<boolean>(() => undefined),
    };
    const locks = memoryLocks();
    const sent = await submitSpend(locks, {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: {
        ...ready.chain,
        sendTransaction: () => Promise.resolve({ ok: true as const, value: 'nope' }),
      },
      journal,
      delay,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => Promise.resolve('refused'),
    });
    expect(sent).toEqual({ ok: false, code: 'request_gone' });
    const again = await submitSpend(locks, {
      permit: ready.permit,
      signed: ready.bytes,
      userId: 'user',
      chain: ready.chain,
      journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(ready.permit.summary.signer),
      claim: () => Promise.resolve('claimed'),
    });
    expect(again).toEqual({ ok: false, code: 'unresolved_journal' });
  });

  it('takes an ask only while the claim can still finish, and still sends a payment with no ask', async () => {
    const limit = SEND_WITHIN_MS - JOURNAL_WAIT_MS - CLAIM_DEADLINE_MS;
    let at = NOW;
    const edge = await signedPay(() => at);
    at = NOW + limit;
    let sends = 0;
    const taken = await submitSpend(memoryLocks(), {
      permit: edge.permit,
      signed: edge.bytes,
      userId: 'user',
      chain: {
        ...edge.chain,
        sendTransaction: () => {
          sends += 1;
          return Promise.resolve({ ok: true as const, value: 'posted' });
        },
      },
      journal: edge.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(edge.permit.summary.signer),
      claim: () => Promise.resolve('claimed'),
    });
    expect(taken.ok).toBe(true);
    if (!taken.ok) return;
    expect(taken.accepted).toBe(true);
    expect(sends).toBe(1);

    at = NOW;
    const late = await signedPay(() => at);
    at = NOW + limit + 1;
    let lateSends = 0;
    let claims = 0;
    const refused = await submitSpend(memoryLocks(), {
      permit: late.permit,
      signed: late.bytes,
      userId: 'user',
      chain: {
        ...late.chain,
        sendTransaction: () => {
          lateSends += 1;
          return Promise.resolve({ ok: true as const, value: 'posted' });
        },
      },
      journal: late.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(late.permit.summary.signer),
      claim: () => {
        claims += 1;
        return Promise.resolve('claimed');
      },
    });
    expect(refused).toEqual({ ok: false, code: 'stale' });
    expect(lateSends).toBe(0);
    expect(claims).toBe(0);
    expect((await late.journal.get('user')).status).toBe('empty');
    const open = await submitSpend(memoryLocks(), {
      permit: late.permit,
      signed: late.bytes,
      userId: 'user',
      chain: {
        ...late.chain,
        sendTransaction: () => {
          lateSends += 1;
          return Promise.resolve({ ok: true as const, value: 'posted' });
        },
      },
      journal: late.journal,
      delay: hang,
      deviceAddress: () => Promise.resolve(late.permit.summary.signer),
    });
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    expect(open.accepted).toBe(true);
    expect(lateSends).toBe(1);
  });

  it('has no browser path that releases a claim', () => {
    const route = new URL('../../../app/api/allowance/release/route.ts', import.meta.url);
    expect(existsSync(route)).toBe(false);
    const send = readFileSync(new URL('../spend/offer-send.ts', import.meta.url), 'utf8');
    expect(send).not.toContain('releaseAsk');
    expect(send).not.toContain('/api/allowance/release');
    const db = readFileSync(
      new URL('../../../../../../packages/db/src/index.ts', import.meta.url),
      'utf8',
    );
    expect(db).not.toContain('releaseUnsentAsk');
  });
});
