import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeContact } from '../src/contacts/contacts.ts';
import { toDbError } from '../src/errors.ts';
import {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalFinalized,
  markProposalSubmitted,
} from '../src/proposals/proposal-status.ts';
import {
  createProposal,
  expireOverdueProposals,
  getProposal,
  listPendingProposals,
} from '../src/proposals/proposals.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  expectDbError,
  minutesAfter,
  newContact,
  newUser,
  sendProposal,
  signature,
  swapProposal,
  T0,
  USDC_MINT,
} from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

describe('createProposal', () => {
  it('stores a swap with what was shown and said, bounds as base-unit strings, pending for 10 minutes', async () => {
    const user = await newUser(database.app);
    const proposal = await createProposal(database.app, user.id, swapProposal(), T0);
    expect(proposal).toMatchObject({
      source: 'voice',
      intent: swapProposal().intent,
      language: 'hi',
      previewText: swapProposal().previewText,
      previewSpeech: swapProposal().previewSpeech,
      bounds: swapProposal().bounds,
      unsignedTransaction: 'AQID',
      rebuild: null,
      status: 'pending',
      transactionSignature: null,
      failureCode: null,
      createdAt: T0,
      expiresAt: minutesAfter(T0, 10),
    });
  });

  it("copies a send's recipient from the user's own contact, never from the caller", async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    const proposal = await createProposal(database.app, user.id, sendProposal(mom), T0);
    expect(proposal.bounds).toEqual({
      kind: 'send',
      inputMint: USDC_MINT,
      inputAmount: '1500000',
      contactId: mom.id,
      recipientAddress: mom.address,
      maxFeeLamports: '10000',
    });
    expect(proposal.rebuild).toEqual({ quote: 'none', slippageBps: 50 });
  });

  it("refuses a send to a removed contact or to another user's contact", async () => {
    const [user, stranger] = [await newUser(database.app), await newUser(database.app)];
    const gone = await newContact(database.app, user, 'Gone');
    await removeContact(database.app, user.id, gone.id, T0);
    await expectDbError(
      createProposal(database.app, user.id, sendProposal(gone), T0),
      'contact_not_found',
    );
    const theirs = await newContact(database.app, stranger, 'Theirs');
    await expectDbError(
      createProposal(database.app, user.id, sendProposal(theirs), T0),
      'contact_not_found',
    );
  });

  it('refuses floats, negative or oversized amounts, mismatched kinds, and nothing to sign or rebuild', async () => {
    const user = await newUser(database.app);
    const base = swapProposal();
    const withBounds = (bounds: Record<string, unknown>) => ({
      ...base,
      bounds: { ...base.bounds, ...bounds },
    });
    const bad: unknown[] = [
      withBounds({ inputAmount: 0.5 }),
      withBounds({ inputAmount: '0.5' }),
      withBounds({ inputAmount: '-5' }),
      withBounds({ inputAmount: '0' }),
      withBounds({ minOutputAmount: '18446744073709551616' }),
      withBounds({ outputMint: base.bounds.inputMint }),
      {
        ...base,
        intent: {
          type: 'send',
          contact: 'Mom',
          token: 'USDC',
          amount: { value: '1', unit: 'token' },
        },
      },
      { ...base, unsignedTransaction: null, rebuild: null },
      { ...base, unsignedTransaction: 'not base64!' },
      { ...base, previewText: '' },
    ];
    for (const proposal of bad) {
      await expectDbError(
        createProposal(database.app, user.id, proposal as never, T0),
        'invalid_input',
      );
    }
  });
});

describe('limits', () => {
  it('allows 3 pending proposals per user, then refuses a 4th until one is settled', async () => {
    const user = await newUser(database.app);
    const made = [];
    for (let i = 0; i < 3; i += 1)
      made.push(await createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, i)));
    await expectDbError(
      createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 3)),
      'proposal_limit_pending',
    );
    await cancelProposal(database.app, user.id, made[0]?.id ?? '', minutesAfter(T0, 3));
    await expect(
      createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 3)),
    ).resolves.toBeDefined();
  });

  it('expires overdue proposals first, so they stop counting as pending', async () => {
    const user = await newUser(database.app);
    for (let i = 0; i < 3; i += 1) await createProposal(database.app, user.id, swapProposal(), T0);
    const later = await createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 10));
    expect(later.status).toBe('pending');
    const statuses = await database.asOwner(
      (sql) =>
        sql<{ status: string; n: string }[]>`
          select status, count(*) as n from voxsol.proposals
          where user_id = ${user.id} group by status order by status
        `,
    );
    expect(statuses.map((row) => [row.status, row.n])).toEqual([
      ['expired', '3'],
      ['pending', '1'],
    ]);
  });

  it('allows 10 proposals in any hour, then refuses the 11th until the hour has passed', async () => {
    const user = await newUser(database.app);
    for (let i = 0; i < 10; i += 1) {
      const proposal = await createProposal(
        database.app,
        user.id,
        swapProposal(),
        minutesAfter(T0, i),
      );
      await cancelProposal(database.app, user.id, proposal.id, minutesAfter(T0, i));
    }
    await expectDbError(
      createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 59)),
      'proposal_limit_hourly',
    );
    await expect(
      createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 60)),
    ).resolves.toBeDefined();
  });

  it('counts limits per user', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    for (let i = 0; i < 3; i += 1) await createProposal(database.app, a.id, swapProposal(), T0);
    await expect(createProposal(database.app, b.id, swapProposal(), T0)).resolves.toBeDefined();
  });
});

describe('the approvals inbox', () => {
  it('lists pending proposals that have not expired, newest first', async () => {
    const user = await newUser(database.app);
    const old = await createProposal(database.app, user.id, swapProposal(), T0);
    const recent = await createProposal(database.app, user.id, swapProposal(), minutesAfter(T0, 5));
    expect(
      (await listPendingProposals(database.app, user.id, minutesAfter(T0, 6))).map((p) => p.id),
    ).toEqual([recent.id, old.id]);
    expect(
      (await listPendingProposals(database.app, user.id, minutesAfter(T0, 10))).map((p) => p.id),
    ).toEqual([recent.id]);
    expect(await expireOverdueProposals(database.app, user.id, minutesAfter(T0, 10))).toBe(1);
    expect((await getProposal(database.app, user.id, old.id))?.status).toBe('expired');
  });
});

describe('status transitions', () => {
  it('moves pending, approved, submitted, finalized, forward in time', async () => {
    const user = await newUser(database.app);
    const { id } = await createProposal(database.app, user.id, swapProposal(), T0);
    expect((await approveProposal(database.app, user.id, id, minutesAfter(T0, 1))).status).toBe(
      'approved',
    );
    const sent = await markProposalSubmitted(
      database.app,
      user.id,
      id,
      signature('tx'),
      minutesAfter(T0, 2),
    );
    expect([sent.status, sent.transactionSignature]).toEqual(['submitted', signature('tx')]);
    const done = await markProposalFinalized(database.app, user.id, id, minutesAfter(T0, 3));
    expect([done.status, done.statusChangedAt]).toEqual(['finalized', minutesAfter(T0, 3)]);
  });

  it('fails an approved or submitted proposal with a fixed code only', async () => {
    const user = await newUser(database.app);
    const a = await createProposal(database.app, user.id, swapProposal(), T0);
    await approveProposal(database.app, user.id, a.id, T0);
    const failed = await markProposalFailed(
      database.app,
      user.id,
      a.id,
      'browser_check_refused',
      T0,
    );
    expect([failed.status, failed.failureCode]).toEqual(['failed', 'browser_check_refused']);
    const b = await createProposal(database.app, user.id, swapProposal(), T0);
    await approveProposal(database.app, user.id, b.id, T0);
    await expectDbError(
      markProposalFailed(database.app, user.id, b.id, 'Error: socket hang up at 1.2.3.4', T0),
      'invalid_input',
    );
  });

  it('refuses every move the lifecycle does not allow', async () => {
    const user = await newUser(database.app);
    const { id } = await createProposal(database.app, user.id, swapProposal(), T0);
    const tx = signature('early');
    await expectDbError(
      markProposalSubmitted(database.app, user.id, id, tx, T0),
      'invalid_transition',
    );
    await expectDbError(markProposalFinalized(database.app, user.id, id, T0), 'invalid_transition');
    await expectDbError(
      markProposalFailed(database.app, user.id, id, 'x', T0),
      'invalid_transition',
    );
    await approveProposal(database.app, user.id, id, T0);
    await expectDbError(approveProposal(database.app, user.id, id, T0), 'invalid_transition');
    await expectDbError(cancelProposal(database.app, user.id, id, T0), 'invalid_transition');
    await markProposalSubmitted(database.app, user.id, id, tx, minutesAfter(T0, 1));
    await expectDbError(
      markProposalSubmitted(database.app, user.id, id, tx, minutesAfter(T0, 1)),
      'invalid_transition',
    );
    await expectDbError(markProposalFinalized(database.app, user.id, id, T0), 'invalid_transition');
    await markProposalFinalized(database.app, user.id, id, minutesAfter(T0, 2));
    await expectDbError(
      markProposalFailed(database.app, user.id, id, 'late', minutesAfter(T0, 3)),
      'invalid_transition',
    );
  });

  it('refuses approval once the 10 minutes are up, and cancelling or expiring a settled one', async () => {
    const user = await newUser(database.app);
    const { id } = await createProposal(database.app, user.id, swapProposal(), T0);
    await expectDbError(
      approveProposal(database.app, user.id, id, minutesAfter(T0, 10)),
      'proposal_expired',
    );
    await cancelProposal(database.app, user.id, id, minutesAfter(T0, 10));
    expect(await expireOverdueProposals(database.app, user.id, minutesAfter(T0, 20))).toBe(0);
  });

  it('is enforced by the database itself, for any role, not only by this package', async () => {
    const user = await newUser(database.app);
    const { id } = await createProposal(database.app, user.id, swapProposal(), T0);
    const attempt = database.asOwner(
      (sql) =>
        sql`update voxsol.proposals set status = 'finalized', transaction_signature = ${signature('x')} where id = ${id}`,
    );
    expect(
      await attempt.then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('invalid_transition');
    const early = database.asOwner(
      (sql) =>
        sql`update voxsol.proposals set status = 'expired', status_changed_at = ${minutesAfter(T0, 9)} where id = ${id}`,
    );
    expect(
      await early.then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('invalid_transition');
  });

  it('reports a proposal the user does not have', async () => {
    const user = await newUser(database.app);
    await expectDbError(
      approveProposal(database.app, user.id, '00000000-0000-4000-8000-000000000000', T0),
      'proposal_not_found',
    );
    expect(
      await getProposal(database.app, user.id, '00000000-0000-4000-8000-000000000000'),
    ).toBeNull();
  });
});
