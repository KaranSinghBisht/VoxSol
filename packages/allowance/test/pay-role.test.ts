// Role 2, "pay": token transfers only to the user's signed contacts (at most
// three), each with its own cap per window. Every refusal below comes from the
// Swig program, not from VoxSol code.

import { generateKeyPairSigner, type Address, type Instruction } from '@solana/kit';
import {
  AuthorityType,
  getApproveInstruction,
  getBurnInstruction,
  getCloseAccountInstruction,
  getSetAuthorityInstruction,
  getTransferCheckedInstruction,
  getTransferInstruction,
} from '@solana-program/token';
import { beforeEach, describe, expect, it } from 'vitest';

import { decodeSwigState, getSignInstruction, SwigErrorCode, type SwigAction } from '../src';
import {
  addRole,
  defaultPayActions,
  DOLLAR,
  expectOk,
  expectRefused,
  makeAllowance,
  makeContacts,
  TEST_WINDOW,
  type Allowance,
  type Contact,
} from './harness/allowance';
import { accountData, send } from './harness/svm';
import { fundAta, OTHER, setTokenAccount, tokenBalance, USDC, WSOL } from './harness/tokens';

let a: Allowance;
let contacts: Contact[];

beforeEach(async () => {
  a = await makeAllowance();
  contacts = await makeContacts(a.svm, 3);
  expectOk(await addRole(a, a.device.address, await defaultPayActions(contacts)));
});

function asDevice(inner: Instruction[], roleId = 1) {
  const ix = getSignInstruction({
    swig: a.swig.config,
    wallet: a.swig.wallet,
    roleId,
    authority: a.device,
    inner,
  });
  return send(a.svm, a.device, [ix]);
}

function pay(source: Address, destination: Address, amount: bigint): Instruction {
  return getTransferInstruction({ source, destination, authority: a.swig.wallet, amount });
}

function contactAt(index: number): Contact {
  const contact = contacts[index];
  if (contact === undefined) {
    throw new Error('No such contact');
  }
  return contact;
}

describe('the pay role', () => {
  it('pays a contact within the cap and counts it against that contact only', async () => {
    expectOk(await asDevice([pay(a.wallet.usdc, contactAt(0).usdc, 3n * DOLLAR)]));
    expect(tokenBalance(a.svm, contactAt(0).usdc)).toBe(3n * DOLLAR);
    const role = decodeSwigState(accountData(a.svm, a.swig.config)).roles[1];
    const limits = (role?.actions ?? []).filter((x) => x.kind === 'tokenRecurringDestinationLimit');
    expect(limits.map((l) => ('current' in l ? l.current : -1n))).toEqual([
      2n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
      5n * DOLLAR,
    ]);
  });

  it('refuses a fourth address', async () => {
    const stranger = await generateKeyPairSigner();
    const theirs = await fundAta(a.svm, stranger.address, USDC, 0n);
    expectRefused(await asDevice([pay(a.wallet.usdc, theirs, DOLLAR)]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('refuses more than the cap, in one transfer or split across two', async () => {
    const to = contactAt(1).usdc;
    expectRefused(await asDevice([pay(a.wallet.usdc, to, 5n * DOLLAR + 1n)]), {
      custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded,
    });
    expectRefused(
      await asDevice([pay(a.wallet.usdc, to, 3n * DOLLAR), pay(a.wallet.usdc, to, 3n * DOLLAR)]),
      { custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded },
    );
  });

  it('refuses a token with no limit, even to a contact', async () => {
    const theirs = await fundAta(a.svm, contactAt(0).owner.address, OTHER, 0n);
    expectRefused(await asDevice([pay(a.wallet.other, theirs, 1n)]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
    const theirSol = await fundAta(a.svm, contactAt(0).owner.address, WSOL, 0n);
    expectRefused(await asDevice([pay(a.wallet.wsol, theirSol, 1n)]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('refuses setting an authority, a delegate, a burn or a close on its accounts', async () => {
    const owner = a.swig.wallet;
    const empty = (await generateKeyPairSigner()).address;
    setTokenAccount(a.svm, empty, USDC, owner, 0n);
    const attempts: Instruction[] = [
      getSetAuthorityInstruction({
        owned: a.wallet.usdc,
        owner,
        authorityType: AuthorityType.AccountOwner,
        newAuthority: a.device.address,
      }),
      getApproveInstruction({
        source: a.wallet.usdc,
        delegate: a.device.address,
        owner,
        amount: DOLLAR,
      }),
      getBurnInstruction({ account: a.wallet.usdc, mint: USDC, authority: owner, amount: 1n }),
      getCloseAccountInstruction({ account: empty, destination: a.device.address, owner }),
    ];
    const expected = [
      SwigErrorCode.AccountDataModifiedUnexpectedly,
      SwigErrorCode.AccountDataModifiedUnexpectedly,
      SwigErrorCode.PermissionDeniedMissingPermission,
      SwigErrorCode.PermissionDeniedMissingPermission,
    ];
    for (const [i, attempt] of attempts.entries()) {
      expectRefused(await asDevice([attempt]), { custom: expected[i] });
    }
    expect(tokenBalance(a.svm, a.wallet.usdc)).toBe(100n * DOLLAR);
  });

  it('matches TransferChecked to a contact as well as Transfer', async () => {
    const checked = getTransferCheckedInstruction({
      source: a.wallet.usdc,
      mint: USDC,
      destination: contactAt(0).usdc,
      authority: a.swig.wallet,
      amount: DOLLAR,
      decimals: 6,
    });
    expectOk(await asDevice([checked]));
    expect(tokenBalance(a.svm, contactAt(0).usdc)).toBe(DOLLAR);
  });

  it('refills each contact on a rolling window that starts at the first spend', async () => {
    const to = contactAt(2).usdc;
    a.svm.warpToSlot(3n * TEST_WINDOW + 700n);
    expectOk(await asDevice([pay(a.wallet.usdc, to, 5n * DOLLAR)]));
    // A fixed window would have refilled at 4,001; this one waits for 4,701.
    a.svm.warpToSlot(4n * TEST_WINDOW + 500n);
    expectRefused(await asDevice([pay(a.wallet.usdc, to, DOLLAR)]), {
      custom: SwigErrorCode.PermissionDeniedRecurringTokenDestinationLimitExceeded,
    });
    a.svm.warpToSlot(4n * TEST_WINDOW + 701n);
    expectOk(await asDevice([pay(a.wallet.usdc, to, 5n * DOLLAR)]));
  });

  it('needs Program(Token) besides the destination limits', async () => {
    const other = await generateKeyPairSigner();
    a.svm.airdrop(other.address, 10_000_000n as never);
    const withoutProgram: SwigAction[] = (await defaultPayActions(contacts)).filter(
      (x) => x.kind !== 'program',
    );
    expectOk(await addRole(a, other.address, withoutProgram));
    const ix = getSignInstruction({
      swig: a.swig.config,
      wallet: a.swig.wallet,
      roleId: 2,
      authority: other,
      inner: [pay(a.wallet.usdc, contactAt(0).usdc, DOLLAR)],
    });
    expectRefused(await send(a.svm, other, [ix]), {
      custom: SwigErrorCode.PermissionDeniedMissingPermission,
    });
  });

  it('can also carry a total per token, charged across all contacts', async () => {
    const other = await generateKeyPairSigner();
    a.svm.airdrop(other.address, 10_000_000n as never);
    const withTotal: SwigAction[] = [
      ...(await defaultPayActions(contacts)),
      { kind: 'tokenLimit', mint: USDC, amount: 6n * DOLLAR },
    ];
    expectOk(await addRole(a, other.address, withTotal));
    const payAs = (to: Address, amount: bigint) =>
      send(a.svm, other, [
        getSignInstruction({
          swig: a.swig.config,
          wallet: a.swig.wallet,
          roleId: 2,
          authority: other,
          inner: [pay(a.wallet.usdc, to, amount)],
        }),
      ]);
    expectOk(await payAs(contactAt(0).usdc, 5n * DOLLAR));
    // Contact 1's own cap has room; the role's total does not.
    expectRefused(await payAs(contactAt(1).usdc, 2n * DOLLAR), {
      custom: SwigErrorCode.PermissionDeniedInsufficientBalance,
    });
    expectOk(await payAs(contactAt(1).usdc, DOLLAR));
  });
});
