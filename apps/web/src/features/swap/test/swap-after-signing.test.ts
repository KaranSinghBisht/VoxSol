import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import { SwapStatusResponse } from '../contract';
import { MAX_POLLS, POLL_INTERVAL_MS, SUBMIT_TIMEOUT_MS } from '../swap-state';
import type { Browser } from './browser-harness';
import {
  approve,
  at,
  freshOrder,
  land,
  onTheSheet,
  pastTheBound,
  posted,
  read,
  signaturesOf,
  statusOf,
} from './swap-paths';
import { strangerId } from './swap-world';

const says = (status: SwapStatusResponse['status'], transactionId: string | null = null) =>
  ok({
    kind: 'ok',
    value: SwapStatusResponse.parse({ status, signature: null, transactionId, failure: null }),
  } as const);
const refuses = (error: 'blockhash_expired' | 'chain_unavailable') =>
  ok({ kind: 'refused', error: { error } } as const);

/** The timers of one length that are due, run; the others stay. */
async function ring(browser: Browser, ms: number): Promise<void> {
  const due = browser.timers.pending.filter((each) => each.ms === ms && !each.cancelled);
  for (const each of due) {
    each.cancelled = true;
    each.task();
  }
  await browser.controller.settled('submit');
}

describe('a signed swap: this browser’s own chain decides, not the server', () => {
  it('ends once, when it is final: the balances are told, the server asked, and reading stops', async () => {
    const onFinalized = vi.fn();
    const { world, browser, proposalId } = await onTheSheet({}, { onFinalized });
    await approve(browser);
    expect(at(browser, 'confirming')).toMatchObject({ view: 'submitted', slow: false });
    expect(onFinalized).not.toHaveBeenCalled();
    const id = await land(world);
    const status = vi.spyOn(browser.api, 'status');
    await read(browser);
    expect(at(browser, 'swapped').transactionId).toBe(id);
    expect([onFinalized.mock.calls.length, status.mock.calls]).toEqual([1, [[proposalId]]]);
    expect(browser.memory.recall(proposalId)?.verdict).toBe('final');
    await read(browser, 3);
    expect([onFinalized.mock.calls.length, status.mock.calls.length]).toEqual([1, 1]);
  });

  it('says it failed when it landed and failed, and tells no one the balances moved', async () => {
    const onFinalized = vi.fn();
    const { world, browser, proposalId } = await onTheSheet({}, { onFinalized });
    await approve(browser);
    await land(world, { failed: true });
    await read(browser);
    expect(at(browser, 'failed').failure).toBe('transaction_failed');
    expect(browser.memory.recall(proposalId)?.verdict).toBe('landed_failed');
    expect(onFinalized).not.toHaveBeenCalled();
  });

  it('is never "swapped" on the server’s word, and still ends so when the server says it failed', async () => {
    const { world, browser } = await onTheSheet();
    await approve(browser);
    const status = vi.spyOn(browser.api, 'status').mockResolvedValue(says('finalized'));
    await read(browser);
    expect(at(browser, 'confirming').view).toBe('server_final');
    status.mockResolvedValue(says('failed'));
    await read(browser);
    expect(at(browser, 'confirming')).toMatchObject({ view: 'unknown', follow: { then: 'fail' } });
    await land(world);
    await read(browser);
    at(browser, 'swapped');
  });

  it('keeps what it last showed while the server can’t be asked', async () => {
    const { browser } = await onTheSheet();
    await approve(browser);
    const status = vi.spyOn(browser.api, 'status');
    for (const answer of [
      unavailable(),
      refuses('chain_unavailable'),
      ok({ kind: 'not_available' } as const),
    ]) {
      status.mockResolvedValueOnce(answer);
      await read(browser);
      expect(at(browser, 'confirming')).toMatchObject({
        view: 'submitted',
        follow: { then: 'fail' },
      });
    }
  });

  it('follows a swap someone else pays for by the wallet’s own signature, and finds it by the ID the server names', async () => {
    const { world, browser } = await onTheSheet({ payer: 'jupiter' });
    const named = strangerId(9);
    vi.spyOn(browser.api, 'submit').mockResolvedValue(says('submitted', named));
    await approve(browser);
    const { follow } = at(browser, 'confirming');
    expect([follow.hint, signaturesOf(follow.signedWire ?? '')]).toEqual([
      named,
      ['', follow.signature],
    ]);
    const asked = vi.spyOn(browser.api, 'status').mockResolvedValue(says('submitted'));
    await read(browser);
    expect(asked).toHaveBeenCalled();
    expect(at(browser, 'confirming').follow.hint).toBe(named);
    expect(world.jupiter.executed).toHaveLength(0);
  });
});

describe('a signed swap that may never have arrived', () => {
  it('posts the same bytes and minimum twice more, then calls it off, and only then may say it failed', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const minimum = at(browser, 'ready').swap.approval.output.minAmount.toString();
    const submit = vi.spyOn(browser.api, 'submit').mockResolvedValue(unavailable());
    const cancel = vi.spyOn(browser.api, 'cancel');
    await approve(browser);
    const { signedWire, resubmits } = at(browser, 'confirming').follow;
    // The first reading comes with the first post, and already posts again.
    expect(resubmits).toBe(1);
    await read(browser);
    expect(at(browser, 'confirming').follow).toMatchObject({ resubmits: 2, fenced: false });
    expect(cancel).not.toHaveBeenCalled();
    await read(browser);
    expect(submit.mock.calls).toEqual(Array(3).fill([proposalId, signedWire, minimum]));
    expect(at(browser, 'confirming').follow).toMatchObject({ fenced: true, then: 'fail' });
    await read(browser, 2);
    expect([submit.mock.calls.length, cancel.mock.calls.length]).toEqual([3, 1]);
    expect(statusOf(world, proposalId)).toBe('cancelled');
    pastTheBound(world);
    await read(browser);
    expect(at(browser, 'failed').failure).toBe('expired_unlanded');
    expect(browser.memory.recall(proposalId)?.verdict).toBe('never');
  });

  it('keeps trying to call it off until the server says it is', async () => {
    const { browser } = await onTheSheet();
    vi.spyOn(browser.api, 'submit').mockResolvedValue(unavailable());
    const cancel = vi.spyOn(browser.api, 'cancel');
    cancel.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(says('submitted'));
    await approve(browser);
    await read(browser, 3);
    expect([cancel.mock.calls.length, at(browser, 'confirming').follow.fenced]).toEqual([2, false]);
    await read(browser);
    expect([cancel.mock.calls.length, at(browser, 'confirming').follow.fenced]).toEqual([3, true]);
  });

  it('doesn’t wait on a post that hangs: after 15 seconds it asks the server where the swap stands', async () => {
    const { browser } = await onTheSheet();
    let hangs = true;
    const submit = browser.api.submit.bind(browser.api);
    browser.api.submit = (...args) => (hangs ? new Promise(() => undefined) : submit(...args));
    const status = vi.spyOn(browser.api, 'status');
    browser.controller.approve(browser.sign);
    await browser.controller.settled('submit');
    await vi.waitFor(() => at(browser, 'confirming'));
    await browser.controller.settled('submit');
    await ring(browser, POLL_INTERVAL_MS);
    expect([at(browser, 'confirming').view, status.mock.calls.length]).toEqual(['sending', 0]);
    hangs = false;
    await ring(browser, SUBMIT_TIMEOUT_MS);
    await browser.controller.settled();
    expect(at(browser, 'confirming').view).toBe('unknown');
    await ring(browser, POLL_INTERVAL_MS);
    expect(status).toHaveBeenCalledTimes(1);
    expect(at(browser, 'confirming')).toMatchObject({
      view: 'submitted',
      follow: { resubmits: 1 },
    });
  });
});

describe('a signed swap whose quote had run out', () => {
  it('asks for a new tap on a fresh quote only once the chain shows the first can’t land', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const submit = vi.spyOn(browser.api, 'submit').mockResolvedValue(refuses('blockhash_expired'));
    await approve(browser);
    const first = at(browser, 'confirming').follow;
    expect(first.then).toBe('refresh');
    await read(browser, 3);
    at(browser, 'confirming');
    expect(submit).toHaveBeenCalledTimes(1);
    submit.mockRestore();
    await freshOrder(world, 15, { lastValidBlockHeight: 1_000_582n });
    pastTheBound(world);
    world.chain.base.heights.confirmed = 1_000_432n;
    await read(browser);
    expect(at(browser, 'ready').swap.proposalId).toBe(proposalId);
    expect(browser.memory.recall(proposalId)?.verdict).toBe('never');
    await approve(browser);
    expect(at(browser, 'confirming').follow.signature).not.toBe(first.signature);
    expect([browser.signs, world.jupiter.executed.length]).toEqual([2, 1]);
  });

  it('says it is over instead, when the proposal’s own time has run out too', async () => {
    const { world, browser } = await onTheSheet();
    vi.spyOn(browser.api, 'submit').mockResolvedValue(refuses('blockhash_expired'));
    await approve(browser);
    world.now = at(browser, 'confirming').target.expiresAt;
    pastTheBound(world);
    await read(browser);
    expect(at(browser, 'failed').failure).toBe('expired_unlanded');
  });
});

describe('a signed swap that takes too long to read', () => {
  it('says so after three minutes and stops, and reads on when asked', async () => {
    const { world, browser } = await onTheSheet();
    await approve(browser);
    browser.controller.checkAgain();
    expect(at(browser, 'confirming').slow, 'nothing to check again yet').toBe(false);
    await read(browser, MAX_POLLS - 2);
    expect(at(browser, 'confirming').slow).toBe(false);
    await read(browser);
    expect(at(browser, 'confirming').slow).toBe(true);
    await browser.controller.settled();
    expect(browser.timers.pending.filter(({ cancelled }) => !cancelled)).toEqual([]);
    const { signature } = at(browser, 'confirming').follow;
    browser.controller.checkAgain();
    await browser.controller.settled();
    expect(at(browser, 'confirming')).toMatchObject({ slow: false, follow: { signature } });
    await land(world);
    await read(browser);
    at(browser, 'swapped');
  });

  it('can be read again after it couldn’t be confirmed, and end as what it was', async () => {
    const { world, browser, proposalId } = await onTheSheet({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    await approve(browser);
    pastTheBound(world);
    await read(browser);
    const { signature } = at(browser, 'unconfirmed').follow;
    expect(browser.memory.recall(proposalId)).toMatchObject({ signature, verdict: null });
    const id = await land(world);
    world.chain.listing = [{ signature: id, slot: 400_999_000n, err: null, blockTime: null }];
    browser.controller.checkAgain();
    await browser.controller.settled();
    expect(at(browser, 'swapped').transactionId).toBe(id);
  });
});

describe('a signature another tab made while this one’s passkey was open', () => {
  /** Approves; `meanwhile` is what the other tab leaves in this browser's memory. */
  async function signedBeside(meanwhile: { signature: string; verdict: 'never' | null }) {
    const { world, browser, proposalId } = await onTheSheet();
    const other = { lifeBound: 1_000_050n, walletPays: true, fromSlot: 5n, ...meanwhile };
    browser.controller.approve(async (checked, latest) => {
      const signed = await browser.sign(checked, latest);
      browser.memory.remember(proposalId, other);
      return signed;
    });
    await browser.controller.settled();
    return { world, browser, proposalId, other };
  }

  it('is the one followed: this tab’s own is never posted, or remembered', async () => {
    const theirs = strangerId(4);
    const { world, browser, proposalId, other } = await signedBeside({
      signature: theirs,
      verdict: null,
    });
    expect([browser.api.submits, world.jupiter.executed.length]).toEqual([0, 0]);
    expect(browser.memory.recall(proposalId)).toEqual(other);
    const { follow, target } = at(browser, 'confirming');
    expect(follow).toMatchObject({ signature: theirs, signedWire: null });
    const { lifeBound, fromSlot, walletPays } = other;
    expect(target).toMatchObject({
      proposalId,
      lifeBound,
      fromSlot,
      walletPays,
      ownSignature: true,
    });
    // Proven unlanded, by the bound that signature had: only then is it over.
    world.chain.base.heights.finalized = lifeBound + 1n;
    await read(browser);
    expect(at(browser, 'failed').failure).toBe('expired_unlanded');
  });

  it('is no reason to hold back once it is known never to have landed', async () => {
    const { world, browser } = await signedBeside({ signature: strangerId(4), verdict: 'never' });
    expect(browser.api.submits).toBe(1);
    const [id] = signaturesOf(posted(world));
    expect(at(browser, 'confirming').follow.signature).toBe(id);
  });
});
