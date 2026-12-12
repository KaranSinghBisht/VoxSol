import { getAddressDecoder, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { BookView } from '@/features/contacts/use-address-book';
import { issuePermit } from '../gate/permit';
import type { PermitSummary } from '../gate/summary';
import { fitsFields, parseAmount, parsedAmounts } from '../setup/amounts';
import { changedKeys, figuresFromPermit } from '../setup/figures';
import { sameShown } from '../setup/latest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { initialSetup, loadKey, reduceSetup, setupOffers, type SetupEvent } from '../setup/model';
import { emptyRefs, emptyRun, startApprove, type StepHooks } from '../setup/run-actions';
import { payableContacts } from '../setup/people';
import { floatText, plannedFigures, stepFee } from '../setup/planned-figures';
import { DEVICE_FLOAT_LAMPORTS } from '../sizing';
import { portfolioFromHoldings, quoteFromHoldings } from '../setup/quote';
import { solRoom } from '../setup/reserve';
import { accountsLanding, resumeLanding, scanLanding } from '../setup/resume';
import { settleLanding } from '../setup/landing';
import { approveOffers, setupScreen, visibleOffers } from '../setup/screen';
import { shownLanding, watchLanding } from '../setup/landing-view';

const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));

function summary(fee: bigint): PermitSummary {
  const signer = addr(3);
  return {
    operation: 'setup',
    config: addr(4),
    signer,
    observed: {
      movements: [{ mint: addr(5), leaves: 4n, arrives: 0n }],
      fee: { payer: signer, paidByUser: true, base: 5_000n, priority: 10_000n },
      deposits: {
        intoOwnAccounts: 0n,
        refundedFromOwnAccounts: 0n,
        openedForOthers: [],
        openedOwnAccounts: [],
      },
      authorityChanges: [],
      closedAccounts: [],
      wallet: { lamportsBefore: 0n, lamportsAfter: 0n },
      accounts: [
        {
          address: addr(8),
          userControlled: false,
          before: null,
          after: {
            lamports: 2n,
            programOwner: addr(1),
            executable: false,
            dataLength: 0,
            token: null,
          },
        },
      ],
    },
    feeLamports: fee,
    leftBehind: [],
    stuck: [],
    staleAtMs: 10,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: signer,
    continues: false,
  };
}

describe('the setup state', () => {
  it('offers only Stop and Move home after a pin stops matching, whatever is remembered', () => {
    const started = reduceSetup(initialSetup('u', 'w'), { type: 'toggle', address: 'a' });
    const halfway = reduceSetup(
      { ...started, forgetKey: true, mayTap: true },
      { type: 'pin_failed' },
    );
    expect(halfway.phase).toBe('halfway');
    expect(setupOffers(halfway)).toEqual(['stop', 'move_home']);
    expect(halfway.selected).toEqual(['a']);
  });

  it('drops a different person, a sign-out, or another wallet', () => {
    const picked = reduceSetup(initialSetup('u', 'w'), { type: 'toggle', address: 'a' });
    expect(
      reduceSetup(picked, { type: 'identity', userId: 'other', wallet: 'w' }).selected,
    ).toEqual([]);
    expect(reduceSetup(picked, { type: 'identity', userId: '', wallet: '' }).phase).toBe('card');
    expect(
      reduceSetup(picked, { type: 'identity', userId: 'u', wallet: 'other' }).selected,
    ).toEqual([]);
    expect(reduceSetup(picked, { type: 'identity', userId: 'u', wallet: 'w' })).toBe(picked);
  });

  it('ignores a permit until the preset write has succeeded', () => {
    const state = initialSetup('u', 'w');
    const refused = reduceSetup(state, { type: 'preset', written: false, forgetKey: true });
    expect(refused.mayTap).toBe(false);
    expect(reduceSetup(refused, { type: 'permit', changes: [] }).phase).toBe('card');
    const open = reduceSetup(state, { type: 'preset', written: true, forgetKey: true });
    expect(open.mayTap).toBe(true);
    expect(open.forgetKey).toBe(true);
    expect(setupOffers({ ...open, phase: 'check' })).toEqual(['stop']);
  });

  it('asks again when the permit differs, and will not begin until the write', () => {
    const checking = { ...initialSetup('u', 'w'), phase: 'check' as const };
    expect(reduceSetup(checking, { type: 'begin' }).phase).toBe('check');
    const ready = { ...checking, mayTap: true };
    const approve = reduceSetup(ready, { type: 'begin' });
    expect(approve.phase).toBe('approve');
    expect(reduceSetup(approve, { type: 'permit', changes: ['fee'] }).phase).toBe('again');
  });

  it('does not finish a setup that already landed a step', () => {
    const mid = {
      ...initialSetup('u', 'w'),
      phase: 'approve' as const,
      mayTap: true,
      approvalIndex: 1,
    };
    expect(reduceSetup(mid, { type: 'close' }).phase).toBe('halfway');
    expect(setupOffers(reduceSetup(mid, { type: 'close' }))).toEqual(['stop', 'move_home']);
  });

  it('reloads onto the exits when the journal is unresolved, even if the scan says ready', async () => {
    const order: string[] = [];
    const result = await settleLanding({
      journal: () => {
        order.push('journal');
        return Promise.resolve({ status: 'ok', entries: [] });
      },
      follow: () => {
        order.push('follow');
        return Promise.resolve();
      },
      scan: () => {
        order.push('scan');
        return Promise.resolve('ready' as const);
      },
    });
    expect(result).toBe('follow');
    expect(order[0]).toBe('journal');
    expect(order).toContain('follow');
    expect(order.indexOf('scan')).toBeGreaterThan(order.indexOf('journal'));
    expect(resumeLanding('unresolved', 'ready')).toBe('follow');
    expect(resumeLanding('corrupt', 'nothing')).toBe('follow');
    expect(setupScreen('follow', 'card')).toBe('exits');
    expect(visibleOffers('exits', initialSetup('u', 'w'))).toEqual(['stop', 'move_home']);
  });

  it('does not follow an empty journal, and a failed scan stays quiet', async () => {
    let followed = false;
    const nothing = await settleLanding({
      journal: () => Promise.resolve({ status: 'empty' }),
      follow: () => {
        followed = true;
        return Promise.resolve();
      },
      scan: () => Promise.resolve('nothing' as const),
    });
    expect(followed).toBe(false);
    expect(nothing).toBe('nothing');
    expect(setupScreen('nothing', 'card')).toBe('card');
    const quiet = await settleLanding({
      journal: () => Promise.resolve({ status: 'empty' }),
      follow: () => Promise.resolve(),
      scan: () => Promise.resolve('failed' as const),
    });
    expect(quiet).toBe('quiet');
    expect(scanLanding(0, false)).toBe('nothing');
    expect(scanLanding(1, false)).toBe('partial');
    expect(scanLanding(1, true)).toBe('ready');
    expect(setupScreen('ready', 'card')).toBe('hidden');
    const shell = { hasRoles: false, hasMoney: false, matches: false, started: true };
    expect(accountsLanding([shell])).toBe('nothing');
    expect(accountsLanding([shell, shell])).toBe('nothing');
    expect(
      accountsLanding([{ hasRoles: true, hasMoney: false, matches: false, started: true }]),
    ).toBe('partial');
    expect(
      accountsLanding([{ hasRoles: false, hasMoney: true, matches: false, started: true }]),
    ).toBe('partial');
    expect(
      accountsLanding([{ hasRoles: true, hasMoney: false, matches: true, started: true }]),
    ).toBe('ready');
    const stranger = { hasRoles: true, hasMoney: true, matches: false, started: false };
    expect(accountsLanding([stranger])).toBe('nothing');
    expect(accountsLanding([{ ...stranger, hasRoles: false }])).toBe('nothing');
    expect(
      accountsLanding([
        stranger,
        { hasRoles: true, hasMoney: false, matches: true, started: true },
      ]),
    ).toBe('ready');
    expect(setupScreen('nothing', 'card')).toBe('card');
  });
});

describe('figures the person approves', () => {
  it('reads every figure from the permit, and names a fee that changed', () => {
    const shown = figuresFromPermit(summary(15_000n));
    expect(shown).toEqual({ fee: 15_000n, leaves: [4n], deposits: 2n, float: 0n });
    expect(changedKeys(shown, { ...shown, fee: 15_001n })).toEqual(['fee']);
    const permit = issuePermit({
      summary: summary(15_000n),
      wire: new Uint8Array([1]),
      messageBytes: new Uint8Array([1]),
      operation: 'setup',
      signer: addr(3),
      config: addr(4),
      now: () => 0,
      mintedAtMs: 0,
      lastValidBlockHeight: 1n,
    });
    const other = issuePermit({
      summary: summary(15_001n),
      wire: new Uint8Array([2]),
      messageBytes: new Uint8Array([2]),
      operation: 'setup',
      signer: addr(3),
      config: addr(4),
      now: () => 0,
      mintedAtMs: 0,
      lastValidBlockHeight: 1n,
    });
    expect(sameShown(permit.summary, permit)).toBe(permit);
    expect(sameShown(permit.summary, other)).toBeNull();
    const wrapped = figuresFromPermit({
      ...summary(15_000n),
      observed: {
        ...summary(15_000n).observed,
        accounts: [
          ...summary(15_000n).observed.accounts,
          {
            address: addr(3),
            userControlled: true,
            before: null,
            after: {
              lamports: 100n,
              programOwner: addr(1),
              executable: false,
              dataLength: 0,
              token: null,
            },
          },
          {
            address: addr(9),
            userControlled: false,
            before: null,
            after: {
              lamports: 5n,
              programOwner: addr(1),
              executable: false,
              dataLength: 165,
              token: {
                mint: addr(5),
                owner: addr(6),
                amount: 3n,
                delegate: null,
                delegatedAmount: 0n,
                isNative: true,
                closeAuthority: null,
                extensions: new Uint8Array(),
              },
            },
          },
        ],
      },
    });
    expect(wrapped.deposits).toBe(4n);
  });

  it('leaves the device float out of the rent and shows it on its own', () => {
    const base = summary(15_000n);
    const withFloat = figuresFromPermit({
      ...base,
      observed: {
        ...base.observed,
        accounts: [
          ...base.observed.accounts,
          {
            address: addr(7),
            userControlled: false,
            before: null,
            after: {
              lamports: DEVICE_FLOAT_LAMPORTS,
              programOwner: addr(1),
              executable: false,
              dataLength: 0,
              token: null,
            },
          },
        ],
      },
    });
    expect(withFloat.deposits).toBe(2n);
    expect(withFloat.float).toBe(DEVICE_FLOAT_LAMPORTS);
  });

  it('numbers one signature plus the priority cap, and the device float', () => {
    expect(stepFee()).toBe(15_000n);
    expect(floatText()).toBe('0.01');
    expect(plannedFigures([{ kind: 'wrap_sol', account: addr(1), lamports: 4n }])).toEqual({
      fee: 15_000n,
      leaves: [4n],
      deposits: 0n,
      float: 0n,
    });
  });
});

describe('what can be put in', () => {
  it('keeps the fee reserve, the rents, and the device float out of the SOL field', () => {
    expect(solRoom(20_000_000n, 1_000_000n, 3)).toBe(3_970_000n);
    expect(solRoom(20_000_000n, 1_000_000n, 1)).toBe(4_000_000n);
    expect(solRoom(1n, 0n, 3)).toBe(0n);
  });

  it('takes the rupee quote from USDC priced in INR', () => {
    expect(quoteFromHoldings({ currency: 'INR', tokens: [{ symbol: 'USDC', price: 90 }] })).toBe(
      90,
    );
    expect(
      quoteFromHoldings({ currency: 'USD', tokens: [{ symbol: 'USDC', price: 1 }] }),
    ).toBeNull();
    expect(
      quoteFromHoldings({ currency: 'INR', tokens: [{ symbol: 'SOL', price: 100 }] }),
    ).toBeNull();
    expect(
      quoteFromHoldings({ currency: 'INR', tokens: [{ symbol: 'USDC', price: Number.NaN }] }),
    ).toBeNull();
  });

  it('turns SOL over USDC in the portfolio into a dollar mantissa', () => {
    const holdings = {
      currency: 'INR',
      tokens: [
        { symbol: 'SOL', price: 18000 },
        { symbol: 'USDC', price: 90 },
      ],
    };
    expect(portfolioFromHoldings(holdings)).toBe(20_000_000_000n);
    expect(
      portfolioFromHoldings({ currency: 'INR', tokens: [{ symbol: 'USDC', price: 90 }] }),
    ).toBeNull();
  });

  it('parses a plain decimal and refuses one past the token decimals', () => {
    expect(parseAmount('', 6)).toBe(0n);
    expect(parseAmount('1.5', 6)).toBe(1_500_000n);
    expect(parseAmount('1.1234567', 6)).toBeNull();
    expect(parsedAmounts({ sol: '1', usdc: '2', usdt: 'no' })).toBeNull();
    expect(fitsFields([2n], [2n])).toBe(true);
    expect(fitsFields([3n], [2n])).toBe(false);
  });

  it('offers only verified contacts', () => {
    const view: BookView = {
      state: 'verified',
      book: {
        status: 'usable',
        entries: [
          { name: 'A', address: addr(1), setAside: null },
          { name: 'B', address: addr(2), setAside: 'duplicate' },
        ],
        change: 0,
        signedAt: null,
      },
    };
    expect(payableContacts(view).map((entry) => entry.name)).toEqual(['A']);
    expect(payableContacts({ state: 'failed' })).toEqual([]);
  });
});

describe('what the sheet may claim', () => {
  it('does not say the allowance account rent comes back', () => {
    expect(en.Allowance.setup.check.rent).toContain('allowance account stays');
    expect(hi.Allowance.setup.check.rent).toContain('रहता');
    expect(en.Allowance.setup.uncertain).toMatch(/may have landed/);
    expect(hi.Allowance.setup.uncertain.length).toBeGreaterThan(10);
  });

  it('does not call the allowance ready until a fresh scan says so', () => {
    const approve = { ...initialSetup('u', addr(3)), phase: 'approve' as const, mayTap: true };
    const last = reduceSetup(approve, { type: 'landed', last: true });
    expect(setupScreen('nothing', last.phase)).not.toBe('done');
    expect(setupScreen('ready', last.phase)).toBe('done');
    expect(setupScreen('halfway', last.phase)).toBe('exits');
    const unsure = reduceSetup(approve, { type: 'uncertain' });
    expect(setupScreen('nothing', unsure.phase)).not.toBe('done');
    expect(setupScreen('nothing', unsure.phase)).not.toBe('quiet');
    expect(setupScreen('halfway', unsure.phase)).toBe('exits');
    expect(setupScreen('ready', unsure.phase)).toBe('exits');
  });

  it('leaves try again and the exits when the first permit does not load', () => {
    const approve = { ...initialSetup('u', addr(3)), phase: 'approve' as const, mayTap: true };
    const failed = reduceSetup(approve, { type: 'failed' });
    expect(failed.permitFailed).toBe(true);
    expect(failed.attempt).toBe(0);
    expect(setupScreen('nothing', failed.phase, failed.permitFailed)).toBe('retry');
    expect(approveOffers(true)).toEqual(['again', 'stop', 'move_home']);
    const again = reduceSetup(failed, { type: 'retry' });
    expect(again.attempt).toBe(1);
    expect(loadKey('approve', 0, failed.attempt, false)).toBe('0:0');
    expect(loadKey('approve', 0, again.attempt, false)).toBe('0:1');
    expect(loadKey('approve', 0, 0, true)).toBeNull();
    const cleared = reduceSetup(again, { type: 'permit', changes: [] });
    expect(cleared.permitFailed).toBe(false);
    expect(cleared.phase).toBe('approve');
  });

  it('keeps the last scan on screen while a new one has not answered', () => {
    const wallet = addr(3);
    const identity = `user:${wallet}`;
    const older = { key: `${identity}:0`, landing: 'nothing' as const };
    expect(shownLanding(wallet, identity, older, 1)).toBe('nothing');
    expect(shownLanding(wallet, identity, { key: `${identity}:1`, landing: 'halfway' }, 1)).toBe(
      'halfway',
    );
    expect(shownLanding(wallet, identity, null, 1)).toBe('hidden');
    expect(shownLanding('nope', identity, older, 0)).toBe('quiet');
  });
});

describe('after the passkey', () => {
  function harness() {
    const permit = issuePermit({
      summary: summary(15_000n),
      wire: new Uint8Array([1]),
      messageBytes: new Uint8Array([1]),
      operation: 'setup',
      signer: addr(3),
      config: addr(4),
      now: () => 0,
      mintedAtMs: 0,
      lastValidBlockHeight: 1n,
    });
    const refs = { current: emptyRefs() };
    refs.current.permit = permit;
    refs.current.shown = permit.summary;
    const events: SetupEvent[] = [];
    const box = { run: emptyRun() };
    return { permit, refs, events, box };
  }

  async function tap(
    failure:
      'withheld' | 'not_checked' | 'changed_after_signing' | 'cancelled' | 'timed_out' | null,
    hooks?: StepHooks,
    options?: { readonly step?: number; readonly asked?: boolean },
  ) {
    const { permit, refs, events, box } = harness();
    if (options?.asked === true) refs.current.asked = true;
    const signed =
      failure === null
        ? {
            ok: true as const,
            value: { permit, bytes: new Uint8Array([1]) },
            timing: { mfaMs: 0, signMs: 0 },
          }
        : { ok: false as const, failure };
    await startApprove(
      options?.step ?? 0,
      'user-1',
      addr(3),
      {} as never,
      () => Promise.resolve(signed),
      refs,
      (event) => {
        events.push(event);
      },
      (update) => {
        box.run = typeof update === 'function' ? update(box.run) : update;
      },
      () => true,
      hooks,
    );
    return { events, quiet: box.run.quiet, asked: refs.current.asked };
  }

  it('asks again when a fresh permit differs, and retries a first step that did not move', async () => {
    for (const failure of ['withheld', 'not_checked', 'changed_after_signing'] as const) {
      const refused = await tap(failure);
      expect(refused.events, failure).toEqual([{ type: 'failed' }]);
      expect(refused.quiet, failure).toBe(false);
    }
    const changed = await tap('withheld', undefined, { asked: true });
    expect(changed.events).toEqual([]);
    expect(changed.asked).toBe(false);
    expect(changed.quiet).toBe(false);
    for (const failure of ['cancelled', 'timed_out'] as const) {
      const stayed = await tap(failure);
      expect(stayed.events, failure).toEqual([]);
      expect(stayed.quiet, failure).toBe(false);
    }
  });

  it('retries a first step the send refused, and a later step that never left', async () => {
    const refused = await tap(null);
    expect(refused.quiet).toBe(false);
    expect(refused.events).toEqual([{ type: 'failed' }]);
    const pin = await tap(null, {
      send: () => Promise.resolve({ ok: false as const, code: 'pin_mismatch' as const }),
    });
    expect(pin.quiet).toBe(false);
    expect(pin.events).toEqual([{ type: 'failed' }]);
    for (const code of ['busy', 'stale', 'chain_unavailable'] as const) {
      const again = await tap(
        null,
        { send: () => Promise.resolve({ ok: false as const, code }) },
        { step: 1 },
      );
      expect(again.events, code).toEqual([{ type: 'failed' }]);
    }
    const landed = await tap(
      null,
      { send: () => Promise.resolve({ ok: false as const, code: 'already_sent' as const }) },
      { step: 0 },
    );
    expect(landed.events).toEqual([{ type: 'halfway' }]);
    const wrong = await tap(
      null,
      { send: () => Promise.resolve({ ok: false as const, code: 'unresolved_journal' as const }) },
      { step: 2 },
    );
    expect(wrong.events).toEqual([{ type: 'halfway' }]);
  });

  it('scans when the first step cannot be confirmed, and does not call that nothing', async () => {
    let scans = 0;
    const stop = watchLanding(() => {
      scans += 1;
    });
    const unsure = await tap(null, {
      send: () =>
        Promise.resolve({
          ok: true as const,
          journaled: true,
          accepted: true,
          rejected: false,
          sent: {
            signature: 'sig',
            operation: 'setup',
            config: addr(4),
            signedWire: new Uint8Array([1]),
            lifeBound: 10n,
          },
        }),
      follow: () => Promise.resolve('unconfirmable'),
    });
    expect(unsure.quiet).toBe(false);
    expect(unsure.events).toEqual([{ type: 'uncertain' }]);
    expect(scans).toBe(1);
    stop();
  });

  it('scans once after the last step, and is ready only from that scan', async () => {
    let scans = 0;
    const done = await tap(null, {
      send: () =>
        Promise.resolve({
          ok: true as const,
          journaled: true,
          accepted: true,
          rejected: false,
          sent: {
            signature: 'sig',
            operation: 'setup',
            config: addr(4),
            signedWire: new Uint8Array([1]),
            lifeBound: 10n,
          },
        }),
      follow: () => Promise.resolve('final'),
      rescan: () => {
        scans += 1;
      },
    });
    expect(done.events).toEqual([{ type: 'landed', last: true }]);
    expect(scans).toBe(1);
    const confirming = reduceSetup(initialSetup('u', addr(3)), { type: 'landed', last: true });
    expect(setupScreen('nothing', confirming.phase)).toBe('confirming');
    expect(setupScreen('ready', confirming.phase)).toBe('done');
  });
});
