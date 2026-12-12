import { getAddressDecoder } from '@solana/kit';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { callRpc, type ChainResult } from '@/features/chain/json-rpc';
import { describe, expect, it } from 'vitest';
import { allowanceJournal } from '../gate/journal';
import type { AllowancePermit } from '../gate/permit';
import type { SpendDeps } from '../gate/spend-types';
import type { SentAllowance } from '../gate/types';
import {
  sendSigned,
  settleSignature,
  type ClaimTarget,
  type SendHooks,
  type SignedSpend,
} from '../spend/offer-send';
import { memoryDatabase } from './memory';

const CONFIG = getAddressDecoder().decode(new Uint8Array(32).fill(4));
const SIG = 'signature';

function sent(): SentAllowance {
  return {
    signature: SIG,
    operation: 'pay',
    config: CONFIG,
    signedWire: new Uint8Array([1]),
    lifeBound: 10n,
  };
}

function followChain(kind: 'final' | 'throw'): BrowserChain {
  const chain = {
    getSignatureStatus: () => {
      if (kind === 'throw') return Promise.reject(new Error('follow broke'));
      return Promise.resolve({
        ok: true,
        value: { value: { state: 'finalized', failed: false }, contextSlot: 1n, source: 'a' },
      });
    },
    getFinalizedPoint: () =>
      Promise.resolve({
        ok: true,
        value: { value: { height: 0n }, contextSlot: 1n, source: 'a' },
      }),
    historyWindow: () => 10_000n,
  };
  return chain as unknown as BrowserChain;
}

function deps(journal: SpendDeps['journal']): SpendDeps {
  return {
    userId: 'user',
    journal,
    now: () => 0,
    chain: { sendTransaction: () => Promise.resolve({ ok: true, value: 'x' }) },
    load: () => Promise.resolve(null),
  } as unknown as SpendDeps;
}

const signed = { permit: {} as AllowancePermit, bytes: new Uint8Array([1]) } satisfies SignedSpend;

const ask: ClaimTarget = { requestId: 'ask', baseUnits: 1n, sol: null };

describe('claiming inside a broadcast', () => {
  it('does not broadcast when the ask is not claimed', async () => {
    let sends = 0;
    let sawClaim = false;
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const result = await sendSigned(
      deps(journal),
      followChain('final'),
      signed,
      ask,
      new AbortController().signal,
      {
        readSignature: () => Promise.resolve({ signature: SIG }),
        claim: () => Promise.resolve('refused' as const),
        submit: async (_locks, input) => {
          sawClaim = input.claim !== undefined;
          const held = await input.claim?.(SIG);
          if (held !== 'claimed' && held !== 'already') {
            return { ok: false, code: 'request_gone' };
          }
          sends += 1;
          return { ok: true, sent: sent(), journaled: true, accepted: true, rejected: false };
        },
      },
    );
    expect(result).toBe('not_sent');
    expect(sawClaim).toBe(true);
    expect(sends).toBe(0);
  });

  it('broadcasts a claimed ask and a payment that has no ask', async () => {
    let sends = 0;
    let claims = 0;
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const hooks: SendHooks = {
      readSignature: () => Promise.resolve({ signature: SIG }),
      claim: () => {
        claims += 1;
        return Promise.resolve('claimed' as const);
      },
      submit: async (_locks, input) => {
        const held = input.claim === undefined ? ('claimed' as const) : await input.claim(SIG);
        if (held !== 'claimed' && held !== 'already') {
          return { ok: false as const, code: 'request_gone' as const };
        }
        sends += 1;
        return { ok: false as const, code: 'journal_failed' as const };
      },
    };
    const signal = new AbortController().signal;
    expect(await sendSigned(deps(journal), followChain('final'), signed, ask, signal, hooks)).toBe(
      'not_sent',
    );
    expect(sends).toBe(1);
    expect(await sendSigned(deps(journal), followChain('final'), signed, null, signal, hooks)).toBe(
      'not_sent',
    );
    expect(sends).toBe(2);
    expect(claims).toBe(1);
  });

  it('says it cannot tell when the follow throws after the send was accepted', async () => {
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const result = await sendSigned(
      deps(journal),
      followChain('throw'),
      signed,
      null,
      new AbortController().signal,
      {
        readSignature: () => Promise.resolve({ signature: SIG }),
        submit: () =>
          Promise.resolve({
            ok: true,
            sent: sent(),
            journaled: true,
            accepted: true,
            rejected: false,
          }),
      },
    );
    expect(result).toBe('cannot_tell');
    expect((await journal.get('user')).status).toBe('empty');
  });

  it('drops the journal when the chain is final but the mark is not proven', async () => {
    const db = memoryDatabase();
    const journal = allowanceJournal(() => db.factory);
    await journal.put({
      userId: 'user',
      operation: 'pay',
      config: CONFIG,
      signature: SIG,
      signedWire: new Uint8Array([1]),
      lastValidBlockHeight: 1n,
      committedAtMs: 1,
    });
    const result = await settleSignature(
      followChain('final'),
      journal,
      sent(),
      new AbortController().signal,
      () => Promise.resolve(null),
    );
    expect(result).toBe('confirmed');
    expect((await journal.get('user')).status).toBe('empty');
  });
});

/** The three shapes sendTransaction returns when the node may already have the bytes. */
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

describe('a send the node may already have', () => {
  it.each([
    ['unreachable', 'unreachable'],
    ['a 5xx', 'http'],
    ['already processed', 'processed'],
  ] as const)('follows the signature when sendTransaction came back %s', async (_label, kind) => {
    const posted = await produced(kind);
    expect(posted.ok).toBe(false);
    const seen: string[] = [];
    const chain = {
      getSignatureStatus: (signature: string) => {
        seen.push(signature);
        return Promise.resolve({
          ok: true,
          value: { value: { state: 'finalized', failed: false }, contextSlot: 1n, source: 'a' },
        });
      },
      getFinalizedPoint: () =>
        Promise.resolve({
          ok: true,
          value: { value: { height: 0n }, contextSlot: 1n, source: 'a' },
        }),
      historyWindow: () => 10_000n,
    } as unknown as BrowserChain;
    const journal = allowanceJournal(() => memoryDatabase().factory);
    const result = await sendSigned(
      deps(journal),
      chain,
      signed,
      null,
      new AbortController().signal,
      {
        readSignature: () => Promise.resolve({ signature: SIG }),
        mark: () => Promise.resolve('marked'),
        submit: () =>
          Promise.resolve({
            ok: true,
            sent: sent(),
            journaled: true,
            accepted: false,
            rejected: false,
          }),
      },
    );
    expect(result).toBe('confirmed');
    expect(result).not.toBe('not_sent');
    expect(seen).toEqual([SIG]);
  });
});
