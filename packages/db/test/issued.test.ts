import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import {
  ISSUED_PER_PROPOSAL_LIMIT,
  listIssuedTransactions,
  recordIssuedTransaction,
  type NewIssuedTransaction,
} from '../src/proposals/issued.ts';
import {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalSubmitted,
} from '../src/proposals/proposal-status.ts';
import { createProposal, getProposal } from '../src/proposals/proposals.ts';
import { eraseUser } from '../src/users/erase.ts';
import { ageProposal, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  newContact,
  newUser,
  sendProposal,
  signature,
  swapProposal,
} from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function issue(n: number, height = 1_000_150): NewIssuedTransaction {
  return {
    messageHash: n.toString(16).padStart(64, '0'),
    lastValidBlockHeight: String(height),
    networkFee: '5000',
    accountDeposit: n % 2 === 0 ? '0' : '1488440',
  };
}

async function pendingSend(): Promise<{ userId: string; id: string }> {
  const user = await newUser(database.app);
  const mom = await newContact(database.app, user, 'Mom');
  const { id } = await createProposal(database.app, user.id, sendProposal(mom));
  return { userId: user.id, id };
}

async function failure(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('recordIssuedTransaction', () => {
  it('records a pending send’s transactions, timed by the database, and lists them oldest first', async () => {
    const { userId, id } = await pendingSend();
    const before = await dbNow(database);
    const first = await recordIssuedTransaction(database.app, userId, id, issue(1, 100));
    await recordIssuedTransaction(database.app, userId, id, issue(2, 200));
    expectBetween(first.createdAt, before, await dbNow(database));
    const listed = await listIssuedTransactions(database.app, userId, id);
    expect(
      listed.map((row) => [row.messageHash, row.lastValidBlockHeight, row.accountDeposit]),
    ).toEqual([
      [issue(1).messageHash, '100', '1488440'],
      [issue(2).messageHash, '200', '0'],
    ]);
  });

  it('refuses the same message twice for one proposal', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1));
    await expectDbError(recordIssuedTransaction(database.app, userId, id, issue(1)), 'conflict');
  });

  it('stops at 20 per proposal', async () => {
    const { userId, id } = await pendingSend();
    for (let n = 1; n <= ISSUED_PER_PROPOSAL_LIMIT; n += 1) {
      await recordIssuedTransaction(database.app, userId, id, issue(n));
    }
    const extra = recordIssuedTransaction(database.app, userId, id, issue(99));
    await expectDbError(extra, 'conflict');
  });

  it('counts on a counter row, so the limit holds at repeatable read too', async () => {
    const { userId, id } = await pendingSend();
    const inRepeatableRead = (n: number) =>
      database.app.begin('isolation level repeatable read', (tx) =>
        recordIssuedTransaction(tx, userId, id, issue(n)),
      );
    for (let n = 1; n <= ISSUED_PER_PROPOSAL_LIMIT; n += 1) await inRepeatableRead(n);
    await expectDbError(inRepeatableRead(99), 'conflict');
    const counted = await database.asOwner(
      (sql) => sql`select issued from voxsol.issued_counts where proposal_id = ${id}`,
    );
    expect(counted.map((row) => Number(row.issued))).toEqual([ISSUED_PER_PROPOSAL_LIMIT]);
  });

  it('keeps the counter out of the app’s reach, and above 20 for no role', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1));
    const read = () => database.app`select issued from voxsol.issued_counts`;
    const reset = () => database.app`update voxsol.issued_counts set issued = 1`;
    expect([await failure(read), await failure(reset)]).toEqual([
      'permission_denied',
      'permission_denied',
    ]);
    const past = () =>
      database.asOwner(
        (sql) => sql`update voxsol.issued_counts set issued = 21 where proposal_id = ${id}`,
      );
    expect(await failure(past)).toBe('invalid_input');
  });

  it('issues only while the send is pending and inside its 10 minutes', async () => {
    const cancelled = await pendingSend();
    await cancelProposal(database.app, cancelled.userId, cancelled.id);
    const late = recordIssuedTransaction(database.app, cancelled.userId, cancelled.id, issue(1));
    await expectDbError(late, 'invalid_transition');
    const overdue = await pendingSend();
    await ageProposal(database, overdue.id, 11);
    const expired = recordIssuedTransaction(database.app, overdue.userId, overdue.id, issue(1));
    await expectDbError(expired, 'proposal_expired');
  });

  it('records a swap’s only with its order’s request ID, and a send’s only without one', async () => {
    const user = await newUser(database.app);
    const swap = await createProposal(database.app, user.id, swapProposal());
    await expectDbError(
      recordIssuedTransaction(database.app, user.id, swap.id, issue(1)),
      'invalid_input',
    );
    const recorded = await recordIssuedTransaction(database.app, user.id, swap.id, {
      ...issue(1),
      orderRequestId: 'a1b2-c3',
      minOutputAmount: '60000000',
    });
    expect([recorded.orderRequestId, recorded.minOutputAmount]).toEqual(['a1b2-c3', '60000000']);
    const listed = await listIssuedTransactions(database.app, user.id, swap.id);
    expect(listed.map((row) => row.minOutputAmount)).toEqual(['60000000']);
    await expectDbError(
      recordIssuedTransaction(database.app, user.id, swap.id, { ...issue(3), orderRequestId: 'x' }),
      'invalid_input',
    );
    const send = await pendingSend();
    await expectDbError(
      recordIssuedTransaction(database.app, send.userId, send.id, {
        ...issue(1),
        orderRequestId: 'a1b2-c3',
        minOutputAmount: '1',
      }),
      'invalid_input',
    );
    await expectDbError(
      recordIssuedTransaction(database.app, user.id, swap.id, {
        ...issue(2),
        orderRequestId: 'a b',
        minOutputAmount: '1',
      }),
      'invalid_input',
    );
  });

  it('refuses another user’s proposal, whose rows that user can’t list either', async () => {
    const user = await newUser(database.app);
    const theirs = await pendingSend();
    await recordIssuedTransaction(database.app, theirs.userId, theirs.id, issue(1));
    await expectDbError(
      recordIssuedTransaction(database.app, user.id, theirs.id, issue(2)),
      'proposal_not_found',
    );
    expect(await listIssuedTransactions(database.app, user.id, theirs.id)).toEqual([]);
  });

  it('never changes a row: the app may not, and the triggers refuse even the owner', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1));
    const update = () =>
      database.app`update voxsol.issued_transactions set network_fee = 1 where proposal_id = ${id}`;
    expect(await failure(update)).toBe('permission_denied');
    const asOwner = (work: 'update' | 'delete' | 'truncate') =>
      database.asOwner(async (sql) => {
        if (work === 'update') await sql`update voxsol.issued_transactions set network_fee = 1`;
        if (work === 'delete') await sql`delete from voxsol.issued_transactions`;
        if (work === 'truncate') await sql`truncate voxsol.issued_transactions`;
      });
    expect(await failure(() => asOwner('update'))).toBe('immutable');
    expect(await failure(() => asOwner('delete'))).toBe('immutable');
    expect(await failure(() => asOwner('truncate'))).toBe('immutable');
  });
});

describe('the submit claim of a send', () => {
  it('records which issued transaction it claimed, once', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1, 100));
    await recordIssuedTransaction(database.app, userId, id, issue(2, 250));
    await approveProposal(database.app, userId, id);
    const claimed = { messageHash: issue(2).messageHash, lastValidBlockHeight: '250' };
    const claim = await markProposalSubmitted(database.app, userId, id, signature('send'), claimed);
    expect([claim.outcome, claim.proposal.claimedTransaction]).toEqual(['claimed', claimed]);
    const again = await markProposalSubmitted(database.app, userId, id, signature('send'), claimed);
    expect(again.outcome).toBe('already_claimed');
    const rewrite = () => database.app`
      update voxsol.proposals set status = 'finalized', claimed_last_valid_block_height = 100
      where id = ${id}
    `;
    expect(await failure(rewrite)).toBe('immutable');
    expect((await getProposal(database.app, userId, id))?.claimedTransaction).toEqual(claimed);
  });

  it('refuses a claim naming a transaction not issued for it, or a height that isn’t its own', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1, 100));
    await approveProposal(database.app, userId, id);
    const unknown = { messageHash: issue(7).messageHash, lastValidBlockHeight: '100' };
    await expectDbError(
      markProposalSubmitted(database.app, userId, id, signature('x'), unknown),
      'invalid_input',
    );
    const taller = { messageHash: issue(1).messageHash, lastValidBlockHeight: '900' };
    await expectDbError(
      markProposalSubmitted(database.app, userId, id, signature('x'), taller),
      'invalid_input',
    );
  });

  it('refuses to claim a send with issued transactions without naming one', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1));
    await approveProposal(database.app, userId, id);
    await expectDbError(
      markProposalSubmitted(database.app, userId, id, signature('bare')),
      'invalid_input',
    );
  });

  it('fails a send only once submitted', async () => {
    const { userId, id } = await pendingSend();
    await approveProposal(database.app, userId, id);
    await expectDbError(
      markProposalFailed(database.app, userId, id, 'rejected'),
      'invalid_transition',
    );
    await markProposalSubmitted(database.app, userId, id, signature('later'));
    expect((await markProposalFailed(database.app, userId, id, 'rejected')).status).toBe('failed');
  });
});

describe('erasure', () => {
  it('deletes a user’s issued transactions with the rest', async () => {
    const { userId, id } = await pendingSend();
    await recordIssuedTransaction(database.app, userId, id, issue(1));
    await database.asOwner((sql) => eraseUser(sql, userId));
    const left = await database.asOwner(
      (sql) =>
        sql`select count(*)::int as n from voxsol.issued_transactions where user_id = ${userId}`,
    );
    expect(left[0]?.n).toBe(0);
  });
});
