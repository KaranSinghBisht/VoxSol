import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compileTransaction,
  createTransactionMessage,
  getAddressDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { DeviceKeySigner } from '../device/status';
import { createDeviceSigner } from '../device/key';
import { FRESH_PERMIT_MS } from '../gate/constants';
import { issuePermit, type AllowancePermit } from '../gate/permit';
import { sameSpend, type PermitSummary, type SpendShown } from '../gate/summary';
import type { SpendResult } from '../gate/spend-types';
import {
  acknowledge,
  answerTap,
  applyFresh,
  resumeJournal,
  showSheet,
  spendLatest,
} from '../spend/machine';
import { solLamportsForPaise, solLamportsForRupees, solPaisePerSol } from '../spend/sol-amount';
import { fakeDeviceKeyStore } from './fake-idb';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));
const NOW = 5_000;
const ADDRESS = getAddressDecoder().decode(new Uint8Array(32).fill(4));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.name === 'node_modules' || entry.name === '.next') return [];
    if (entry.isDirectory()) return files(path);
    return path.endsWith('.ts') || path.endsWith('.tsx') ? [path] : [];
  });
}

function observed(): PermitSummary['observed'] {
  return {
    movements: [],
    fee: { payer: ADDRESS, paidByUser: false, base: 5_000n, priority: 0n },
    deposits: {
      intoOwnAccounts: 0n,
      refundedFromOwnAccounts: 0n,
      openedForOthers: [],
      openedOwnAccounts: [],
    },
    authorityChanges: [],
    closedAccounts: [],
    wallet: { lamportsBefore: 0n, lamportsAfter: 0n },
    accounts: [],
  };
}

function shown(minimum: bigint): SpendShown {
  return {
    kind: 'trade',
    roleId: 1,
    amount: 1_000_000n,
    minimum,
    inputMint: ADDRESS,
    outputMint: ADDRESS,
    contact: null,
    leftAfter: 0n,
    risesAt: null,
    held: 1_000_000n,
  };
}

function summary(signer: Address, minimum: bigint, staleAtMs: number): PermitSummary {
  return {
    operation: 'trade',
    config: ADDRESS,
    signer,
    observed: observed(),
    feeLamports: 5_000n,
    leftBehind: [],
    stuck: [],
    staleAtMs,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: ADDRESS,
    continues: false,
    spend: shown(minimum),
  };
}

function compiled(feePayer: Address) {
  const blockhash = getAddressDecoder().decode(
    new Uint8Array(32).fill(250),
  ) as unknown as Blockhash;
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (each) => setTransactionMessageFeePayer(feePayer, each),
    (each) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash, lastValidBlockHeight: 1_000n },
        each,
      ),
  );
  return compileTransaction(message);
}

function permitFor(
  signer: Address,
  minimum: bigint,
  staleAtMs = NOW + FRESH_PERMIT_MS,
): AllowancePermit {
  const transaction = compiled(signer);
  return issuePermit({
    summary: summary(signer, minimum, staleAtMs),
    wire: Uint8Array.from(getTransactionEncoder().encode(transaction)),
    messageBytes: Uint8Array.from(transaction.messageBytes),
    operation: 'trade',
    signer,
    config: ADDRESS,
    now: () => NOW,
    mintedAtMs: NOW,
    lastValidBlockHeight: 1_000n,
    chainSlot: 1n,
  });
}

async function signer(): Promise<DeviceKeySigner> {
  const created = await createDeviceSigner(fakeDeviceKeyStore(), 'user-1', {
    persistence: { persist: () => Promise.resolve(true), persisted: () => Promise.resolve(true) },
  });
  if (!created.ok) throw new Error(created.problem);
  return created.signer;
}

function counting(inner: DeviceKeySigner): {
  readonly signer: DeviceKeySigner;
  readonly signs: () => number;
} {
  let count = 0;
  return {
    signs: () => count,
    signer: {
      address: inner.address,
      signTransactions: (transactions) => {
        count += 1;
        return inner.signTransactions(transactions);
      },
    },
  };
}

describe('the spend tap', () => {
  it('signs once when the tap is given twice', async () => {
    const keys = await signer();
    const counted = counting(keys);
    const permit = permitFor(keys.address, 1_000_000n);
    const latest = spendLatest(
      permit,
      () => Promise.resolve({ ok: true, permit }),
      () => undefined,
    );
    const first = answerTap(showSheet('trade', permit, 'none'), counted.signer, latest, () => NOW);
    const second = answerTap(first, counted.signer, latest, () => NOW);
    expect(second.pending).toBe(first.pending);
    const signed = await first.pending;
    expect(signed?.ok).toBe(true);
    expect(counted.signs()).toBe(1);
  });

  it('a stale sheet asks again and does not sign', async () => {
    const keys = await signer();
    const counted = counting(keys);
    const permit = permitFor(keys.address, 1_000_000n);
    const next = answerTap(
      showSheet('trade', permit, 'none'),
      counted.signer,
      () => Promise.resolve(permit),
      () => {
        return permit.summary.staleAtMs + 1;
      },
    );
    expect(next.phase).toBe('regate');
    expect(next.pending).toBeNull();
    expect(counted.signs()).toBe(0);
  });

  it('shows a worse minimum before it can be tapped', async () => {
    const keys = await signer();
    const counted = counting(keys);
    const sheet = permitFor(keys.address, 1_000_000n);
    const worse = permitFor(keys.address, 1n);
    const shown: { value: SpendResult | null } = { value: null };
    const latest = spendLatest(
      sheet,
      () => Promise.resolve({ ok: true, permit: worse }),
      (next) => {
        shown.value = next;
      },
    );
    const signing = answerTap(showSheet('trade', sheet, 'none'), counted.signer, latest, () => NOW);
    const signed = await signing.pending;
    expect(signed?.ok).toBe(false);
    if (signed === null || signed.ok) return;
    expect(signed.failure).toBe('withheld');
    expect(counted.signs()).toBe(0);
    const heard = shown.value;
    if (heard === null || !heard.ok) throw new Error('the fresh permit was not shown');
    const looked = applyFresh(signing, heard);
    expect(looked.phase).toBe('changed');
    expect(looked.canApprove).toBe(false);
    expect(answerTap(looked, counted.signer, latest, () => NOW).signing).toBe(false);
    const again = acknowledge(looked);
    expect(again.canApprove).toBe(true);
    expect(again.permit?.summary.spend?.minimum).toBe(1n);
    expect(sameSpend(sheet.summary, worse.summary)).toBe(false);
  });

  it('treats a young permit as the same sheet', () => {
    const left = summary(ADDRESS, 1_000_000n, 1);
    const right = summary(ADDRESS, 1_000_000n, 2);
    expect(sameSpend(left, right)).toBe(true);
  });

  it('a payment cannot be tapped until screening is clear', async () => {
    const keys = await signer();
    const counted = counting(keys);
    const permit = permitFor(keys.address, 1_000_000n);
    const waiting = showSheet('pay', permit, 'pending');
    expect(waiting.canApprove).toBe(false);
    const tapped = answerTap(
      waiting,
      counted.signer,
      () => Promise.resolve(permit),
      () => NOW,
    );
    expect(tapped.signing).toBe(false);
    expect(counted.signs()).toBe(0);
    const listed = answerTap(
      showSheet('pay', permit, 'listed'),
      counted.signer,
      () => Promise.resolve(permit),
      () => NOW,
    );
    expect(listed.signing).toBe(false);
    const clear = showSheet('pay', permit, 'clear');
    expect(clear.canApprove).toBe(true);
  });

  it('a reload follows the journal and does not offer another tap', async () => {
    const keys = await signer();
    const counted = counting(keys);
    const following = resumeJournal('pay');
    expect(following?.phase).toBe('following');
    if (following === null) return;
    const tapped = answerTap(
      following,
      counted.signer,
      () => Promise.resolve(null),
      () => NOW,
    );
    expect(tapped).toBe(following);
    expect(counted.signs()).toBe(0);
    expect(resumeJournal('stop')).toBeNull();
  });

  it('only the device signer signs, and only the offer calls the tap', () => {
    const signed: string[] = [];
    const device: string[] = [];
    const answers: string[] = [];
    const taps: string[] = [];
    for (const path of files(SRC)) {
      if (path.includes(`${sep}test${sep}`)) continue;
      const text = readFileSync(path, 'utf8');
      if (text.includes('.signTransactions(')) signed.push(path);
      if (text.includes('sign-device')) device.push(path);
      if (text.includes('answerTap(')) answers.push(path);
      if (path.includes(`${sep}allowance${sep}`) && /\btap\(/.test(text)) taps.push(path);
    }
    const end = (path: string) => relative(SRC, path);
    expect(signed.map(end)).toEqual([join('features', 'signing', 'sign-device.ts')]);
    // The fee sweep signs with the device key from the exit, after the stop. It is not the spend tap.
    expect(device.map(end)).toEqual([
      join('features', 'allowance', 'exit', 'exit-live.ts'),
      join('features', 'allowance', 'spend', 'machine.ts'),
    ]);
    expect(answers.map(end).sort()).toEqual(
      [
        join('features', 'allowance', 'spend', 'machine.ts'),
        join('features', 'allowance', 'spend', 'offer-actions.ts'),
      ].sort(),
    );
    expect(taps.map(end).sort()).toEqual(
      [
        join('features', 'allowance', 'spend', 'offer-actions.ts'),
        join('features', 'allowance', 'spend', 'offer-hook.ts'),
      ].sort(),
    );
    const machine = readFileSync(join(SRC, 'features/allowance/spend/machine.ts'), 'utf8');
    expect(machine).toContain('signDevice(');
    expect(machine).not.toContain('promptMfa');
  });
});

function tradeSheet(
  patch: Partial<SpendShown> = {},
  feeLamports = 5_000n,
  intoOwnAccounts = 0n,
  movements: PermitSummary['observed']['movements'] = [],
): PermitSummary {
  const base = summary(ADDRESS, 1_000_000n, 1);
  const output = getAddressDecoder().decode(new Uint8Array(32).fill(9));
  return {
    ...base,
    feeLamports,
    observed: {
      ...base.observed,
      movements,
      deposits: { ...base.observed.deposits, intoOwnAccounts },
    },
    spend: {
      ...(base.spend as SpendShown),
      outputMint: output,
      ...patch,
    },
  };
}

describe('whether a fresh permit is the same sheet', () => {
  it('treats a higher simulated output as the same swap', () => {
    const output = getAddressDecoder().decode(new Uint8Array(32).fill(9));
    const sheet = tradeSheet();
    const fresh = tradeSheet({}, 5_000n, 0n, [{ mint: output, leaves: 0n, arrives: 9n }]);
    expect(sameSpend(sheet, fresh)).toBe(true);
  });

  it('refuses a swap that costs more, mints something else, or leaves more', () => {
    const sheet = tradeSheet();
    expect(sameSpend(sheet, tradeSheet({ minimum: 1n }))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({ amount: 2n }))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({ roleId: 9 }))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({ inputMint: sheet.spend?.outputMint ?? ADDRESS }))).toBe(
      false,
    );
    expect(sameSpend(sheet, tradeSheet({ outputMint: ADDRESS }))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({ contact: ADDRESS }))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({}, 9_000n))).toBe(false);
    expect(sameSpend(sheet, tradeSheet({}, 5_000n, 1n))).toBe(false);
    const input = sheet.spend?.inputMint ?? ADDRESS;
    expect(
      sameSpend(sheet, tradeSheet({}, 5_000n, 0n, [{ mint: input, leaves: 1n, arrives: 0n }])),
    ).toBe(false);
    expect(sameSpend(tradeSheet({}, 9_000n), sheet)).toBe(true);
  });

  it('keeps a payment exact, including a young permit', () => {
    const pay = (stale: number, amount: bigint): PermitSummary => {
      const base = summary(ADDRESS, amount, stale);
      return {
        ...base,
        operation: 'pay',
        spend: { ...(base.spend as SpendShown), kind: 'pay', amount, minimum: amount },
      };
    };
    expect(sameSpend(pay(1, 5n), pay(2, 5n))).toBe(true);
    expect(sameSpend(pay(1, 5n), pay(1, 6n))).toBe(false);
  });
});

describe('rupees into sol', () => {
  it('uses the higher of the two prices when they agree', () => {
    const pair = { price: 100_000_000n, conf: 10_000_000n, portfolio: 100_000_000n };
    expect(solPaisePerSol(pair)).toBe(11_220n);
    const one = solLamportsForRupees(102n, {
      price: 100_000_000n,
      conf: 0n,
      portfolio: 100_000_000n,
    });
    expect(one).toBe(1_000_000_000n);
    expect(
      solLamportsForPaise(10_200n, {
        price: 100_000_000n,
        conf: 0n,
        portfolio: 100_000_000n,
      }),
    ).toBe(1_000_000_000n);
  });

  it('refuses when the two prices differ by more than 15 percent', () => {
    expect(solPaisePerSol({ price: 100n, conf: 16n, portfolio: 100n })).toBeNull();
    expect(solLamportsForRupees(1n, { price: 100n, conf: 0n, portfolio: 0n })).toBeNull();
    expect(solLamportsForPaise(10_200n, { price: 100n, conf: 16n, portfolio: 100n })).toBeNull();
  });
});
