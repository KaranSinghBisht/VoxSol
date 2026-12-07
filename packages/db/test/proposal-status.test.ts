import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalFinalized,
  markProposalSubmitted,
} from '../src/proposals/proposal-status.ts';
import { createProposal, expireOverdueProposals } from '../src/proposals/proposals.ts';
import { ageProposal, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newUser, signature, swapProposal } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

const NOWHERE = '00000000-0000-4000-8000-000000000000';

async function pending(): Promise<{ userId: string; id: string }> {
  const user = await newUser(database.app);
  const { id } = await createProposal(database.app, user.id, swapProposal());
  return { userId: user.id, id };
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('the lifecycle', () => {
  it('moves pending, approved, submitted, finalized, each timed by the database', async () => {
    const { userId, id } = await pending();
    const before = await dbNow(database);
    const approved = await approveProposal(database.app, userId, id);
    expect(approved.status).toBe('approved');
    expectBetween(approved.statusChangedAt, before, await dbNow(database));
    const claim = await markProposalSubmitted(database.app, userId, id, signature('tx'));
    expect([claim.outcome, claim.proposal.status, claim.proposal.transactionSignature]).toEqual([
      'claimed',
      'submitted',
      signature('tx'),
    ]);
    expect((await markProposalFinalized(database.app, userId, id)).status).toBe('finalized');
  });

  it('fails an approved or submitted proposal with a fixed code only', async () => {
    const a = await pending();
    await approveProposal(database.app, a.userId, a.id);
    const failed = await markProposalFailed(database.app, a.userId, a.id, 'browser_check_refused');
    expect([failed.status, failed.failureCode]).toEqual(['failed', 'browser_check_refused']);
    const b = await pending();
    await approveProposal(database.app, b.userId, b.id);
    const message = markProposalFailed(database.app, b.userId, b.id, 'Error: socket hang up');
    await expectDbError(message, 'invalid_input');
  });

  it('refuses every move the lifecycle does not allow, and any repeat', async () => {
    const { userId, id } = await pending();
    const tx = signature('early');
    await expectDbError(markProposalFinalized(database.app, userId, id), 'invalid_transition');
    await expectDbError(markProposalFailed(database.app, userId, id, 'x'), 'invalid_transition');
    await expectDbError(markProposalSubmitted(database.app, userId, id, tx), 'invalid_transition');
    await approveProposal(database.app, userId, id);
    await expectDbError(approveProposal(database.app, userId, id), 'invalid_transition');
    await expectDbError(cancelProposal(database.app, userId, id), 'invalid_transition');
    await markProposalSubmitted(database.app, userId, id, tx);
    await markProposalFinalized(database.app, userId, id);
    await expectDbError(markProposalFinalized(database.app, userId, id), 'invalid_transition');
    await expectDbError(markProposalFailed(database.app, userId, id, 'late'), 'invalid_transition');
  });

  it('finalizes a proposal only from submitted', async () => {
    const fromPending = await pending();
    const fromApproved = await pending();
    await approveProposal(database.app, fromApproved.userId, fromApproved.id);
    const fromCancelled = await pending();
    await cancelProposal(database.app, fromCancelled.userId, fromCancelled.id);
    const fromFailed = await pending();
    await approveProposal(database.app, fromFailed.userId, fromFailed.id);
    await markProposalFailed(database.app, fromFailed.userId, fromFailed.id, 'x');
    for (const { userId, id } of [fromPending, fromApproved, fromCancelled, fromFailed]) {
      await expectDbError(markProposalFinalized(database.app, userId, id), 'invalid_transition');
    }
    await markProposalSubmitted(
      database.app,
      fromApproved.userId,
      fromApproved.id,
      signature('ok'),
    );
    const finalized = await markProposalFinalized(
      database.app,
      fromApproved.userId,
      fromApproved.id,
    );
    expect(finalized.status).toBe('finalized');
  });

  it('reports a proposal the user does not have', async () => {
    const user = await newUser(database.app);
    await expectDbError(approveProposal(database.app, user.id, NOWHERE), 'proposal_not_found');
    const claim = markProposalSubmitted(database.app, user.id, NOWHERE, signature('n'));
    await expectDbError(claim, 'proposal_not_found');
  });
});

describe('expiry, by the database clock', () => {
  it('refuses approval in a transaction that was opened before the proposal expired', async () => {
    const { userId, id } = await pending();
    // Expires a second and a half from now.
    await ageProposal(database, id, (600 - 1.5) / 60);
    const approval = database.app.begin(async (tx) => {
      await tx`select 1`;
      await tx`select pg_sleep(2)`;
      return approveProposal(tx, userId, id);
    });
    await expectDbError(approval, 'proposal_expired');
  });

  it('refuses approval once the 10 minutes are up, also after the row is marked expired', async () => {
    const { userId, id } = await pending();
    await ageProposal(database, id, 10);
    await expectDbError(approveProposal(database.app, userId, id), 'proposal_expired');
    expect(await expireOverdueProposals(database.app, userId)).toBe(1);
    await expectDbError(approveProposal(database.app, userId, id), 'proposal_expired');
  });

  it('allows approval just inside the 10 minutes', async () => {
    const { userId, id } = await pending();
    await ageProposal(database, id, 9);
    expect((await approveProposal(database.app, userId, id)).status).toBe('approved');
  });

  it('does not expire a proposal early, whoever asks', async () => {
    const { id } = await pending();
    const early = (): Promise<unknown> =>
      database.asOwner(
        (sql) => sql`update voxsol.proposals set status = 'expired' where id = ${id}`,
      );
    expect(await outcome(early)).toBe('invalid_transition');
  });
});

describe('the database enforces it for every role', () => {
  it('refuses a jump from pending to finalized, even by the owner', async () => {
    const { id } = await pending();
    const jump = (): Promise<unknown> =>
      database.asOwner(
        (sql) => sql`
          update voxsol.proposals set status = 'finalized', transaction_signature = ${signature('j')}
          where id = ${id}
        `,
      );
    expect(await outcome(jump)).toBe('invalid_transition');
  });

  it('pins the transaction signature once recorded', async () => {
    const { userId, id } = await pending();
    await approveProposal(database.app, userId, id);
    await markProposalSubmitted(database.app, userId, id, signature('first'));
    const swap = (): Promise<unknown> =>
      database.app`
        update voxsol.proposals set status = 'finalized', transaction_signature = ${signature('second')}
        where id = ${id}
      `;
    expect(await outcome(swap)).toBe('immutable');
  });

  it('lets the app write no time, even beside a status', async () => {
    const { id } = await pending();
    const write = (): Promise<unknown> =>
      database.app`
        update voxsol.proposals set status = 'approved', status_changed_at = '2000-01-01'
        where id = ${id}
      `;
    expect(await outcome(write)).toBe('permission_denied');
  });
});

describe('markProposalSubmitted is the claim that sends once', () => {
  it('gives the claim to the first caller and "already claimed" to every later one', async () => {
    const { userId, id } = await pending();
    await approveProposal(database.app, userId, id);
    const first = await markProposalSubmitted(database.app, userId, id, signature('one'));
    const second = await markProposalSubmitted(database.app, userId, id, signature('two'));
    expect(first.outcome).toBe('claimed');
    expect(second.outcome).toBe('already_claimed');
    expect(second.proposal.transactionSignature).toBe(signature('one'));
    await markProposalFinalized(database.app, userId, id);
    const late = await markProposalSubmitted(database.app, userId, id, signature('one'));
    expect([late.outcome, late.proposal.status]).toEqual(['already_claimed', 'finalized']);
  });

  it('still refuses a proposal that was never approved, or failed before anyone claimed it', async () => {
    const { userId, id } = await pending();
    await expectDbError(
      markProposalSubmitted(database.app, userId, id, signature('a')),
      'invalid_transition',
    );
    await approveProposal(database.app, userId, id);
    await markProposalFailed(database.app, userId, id, 'browser_check_refused');
    await expectDbError(
      markProposalSubmitted(database.app, userId, id, signature('a')),
      'invalid_transition',
    );
  });
});
