import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendAudit, verifyAuditChain } from '../../src/audit/audit-log.ts';
import type { Db } from '../../src/client.ts';
import { verifiedContactChange } from '../../src/contacts/contact-change.ts';
import { applyContactChange, getAddressBook } from '../../src/contacts/contacts.ts';
import { toDbError } from '../../src/errors.ts';
import { createInvite, redeemInvite } from '../../src/invites/invites.ts';
import { recordIssuedTransaction } from '../../src/proposals/issued.ts';
import { claimProposal } from '../../src/proposals/proposal-lock.ts';
import { approveProposal, markProposalSubmitted } from '../../src/proposals/proposal-status.ts';
import { createProposal } from '../../src/proposals/proposals.ts';
import { readSpendStanding, reserveSpend, settleSpend } from '../../src/spend/spend.ts';
import { SPEND_RULES, spendCost } from '../../src/spend/spend-rules.ts';
import {
  changeFields,
  newContact,
  newUser,
  sendProposal,
  signature,
  swapProposal,
} from '../support/fixtures.ts';
import {
  startRealDatabase,
  TEST_DATABASE_URL,
  waitForBlocked,
  type RealDatabase,
} from './support/real-database.ts';

/**
 * Races that only a real Postgres can run: separate sessions whose
 * transactions overlap. Each test lines its contenders up behind a lock it
 * holds, waits until they are all blocked, then lets go, so they truly
 * arrive together. Remove the lock a feature relies on and its test fails.
 * Runs only when TEST_DATABASE_URL is set (README: "Integration tests").
 */

const CONTENDERS = 6;

let database: RealDatabase;
let clients: Db[] = [];

/** How each contender's call ended: 'ok', or its DbError code. */
async function settle(calls: Promise<unknown>[]): Promise<string[]> {
  const results = await Promise.allSettled(calls);
  return results.map((result) =>
    result.status === 'fulfilled' ? 'ok' : toDbError(result.reason).code,
  );
}

function count(outcomes: readonly string[], value: string): number {
  return outcomes.filter((outcome) => outcome === value).length;
}

function client(i: number): Db {
  return clients[i % CONTENDERS] ?? clients[0] ?? database.owner;
}

/** The nth transaction issued for a test send: only its hash differs. */
function issued(n: number) {
  return {
    messageHash: n.toString(16).padStart(64, '0'),
    lastValidBlockHeight: '1000150',
    networkFee: '5000',
    accountDeposit: '0',
  };
}

/** A pending send with 19 transactions issued: one place left. */
async function nineteenIssued(): Promise<{ userId: string; id: string }> {
  const user = await newUser(client(0));
  const mom = await newContact(client(0), user, 'Mom');
  const { id } = await createProposal(client(0), user.id, sendProposal(mom));
  for (let n = 1; n < 20; n += 1) await recordIssuedTransaction(client(0), user.id, id, issued(n));
  return { userId: user.id, id };
}

/** How many rows are issued for the proposal, read as the owner. */
async function issuedCount(proposalId: string): Promise<number> {
  const rows = await database.owner`
    select count(*)::int as n from voxsol.issued_transactions where proposal_id = ${proposalId}
  `;
  return Number(rows[0]?.n);
}

/** The most one text-to-speech call may reserve: 600 characters. */
const LONGEST_TTS = spendCost('text_to_speech', SPEND_RULES.ttsMaxCharacters);
const TTS = { kind: 'text_to_speech', units: SPEND_RULES.ttsMaxCharacters } as const;

/** Sets a counter as the owner, so a race starts this close to a limit. */
async function setSpent(table: 'day' | 'month', spent: number, userId?: string): Promise<void> {
  if (table === 'day') {
    await database.owner`
      insert into voxsol.spend_daily (user_id, day, spent)
      select ${userId ?? null}, p.day, ${spent} from voxsol.spend_period(voxsol.clock()) p
      on conflict (user_id, day) do update set spent = excluded.spent
    `;
    return;
  }
  await database.owner`
    insert into voxsol.spend_monthly (month, spent)
    select p.month, ${spent} from voxsol.spend_period(voxsol.clock()) p
    on conflict (month) do update set spent = excluded.spent
  `;
}

/** The month's counter, read as the owner. */
async function monthSpent(): Promise<number> {
  const rows = await database.owner`
    select coalesce((select m.spent from voxsol.spend_monthly m where m.month = p.month), 0)::text
      as spent
    from voxsol.spend_period(voxsol.clock()) p
  `;
  return Number(rows[0]?.spent);
}

/** How each reservation ended: its outcome, or its DbError code when it failed. */
async function reservations(calls: Promise<{ outcome: string }>[]): Promise<string[]> {
  const results = await Promise.allSettled(calls);
  return results.map((result) =>
    result.status === 'fulfilled' ? result.value.outcome : toDbError(result.reason).code,
  );
}

describe.skipIf(TEST_DATABASE_URL === undefined)('races on a real Postgres', () => {
  beforeAll(async () => {
    database = await startRealDatabase(TEST_DATABASE_URL ?? '');
    clients = await Promise.all(Array.from({ length: CONTENDERS }, () => database.connectApp()));
  });

  afterAll(async () => {
    await database.stop();
  });

  it('lets exactly 3 of many concurrent creates through the pending limit', async () => {
    const user = await newUser(client(0));
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.proposals:${user.id}`}, 0))`,
    );
    const calls = clients.map((c) => createProposal(c, user.id, swapProposal()));
    expect(
      await waitForBlocked(database.owner, CONTENDERS),
      'creates never all blocked on the lock',
    ).toBe(true);
    await gate.release();
    const outcomes = await settle(calls);
    expect(count(outcomes, 'ok')).toBe(3);
    expect(count(outcomes, 'proposal_limit_pending')).toBe(CONTENDERS - 3);
  });

  it('gives the submit claim to exactly one of two callers at the same moment', async () => {
    const user = await newUser(client(0));
    const { id } = await createProposal(client(0), user.id, swapProposal());
    await approveProposal(client(0), user.id, id);
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.proposals where id = ${id} for update`,
    );
    const calls = [
      markProposalSubmitted(client(1), user.id, id, signature('first')),
      markProposalSubmitted(client(2), user.id, id, signature('second')),
    ];
    expect(await waitForBlocked(database.owner, 2), 'claims never both blocked on the row').toBe(
      true,
    );
    await gate.release();
    const claims = await Promise.all(calls);
    expect(claims.map((claim) => claim.outcome).sort()).toEqual(['already_claimed', 'claimed']);
    const signatures = new Set(claims.map((claim) => claim.proposal.transactionSignature));
    expect(signatures.size).toBe(1);
  });

  it('gives a pending send’s claim to exactly one of two submits, the other already_claimed', async () => {
    const user = await newUser(client(0));
    const mom = await newContact(client(0), user, 'Mom');
    const { id } = await createProposal(client(0), user.id, sendProposal(mom));
    const { messageHash, lastValidBlockHeight } = issued(1);
    await recordIssuedTransaction(client(0), user.id, id, issued(1));
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.proposals where id = ${id} for update`,
    );
    // Each submit approves the pending send and claims it, in a transaction of its own.
    const calls = [1, 2].map((n) =>
      client(n).begin((tx) =>
        claimProposal(tx, user.id, id, signature(`send ${String(n)}`), {
          messageHash,
          lastValidBlockHeight,
        }),
      ),
    );
    expect(await waitForBlocked(database.owner, 2), 'claims never both blocked on the row').toBe(
      true,
    );
    await gate.release();
    const outcomes = await settle(calls);
    expect(outcomes).toEqual(['ok', 'ok']);
    const claims = await Promise.all(calls);
    expect(claims.map((claim) => claim.outcome).sort()).toEqual(['already_claimed', 'claimed']);
    expect(new Set(claims.map((claim) => claim.proposal.transactionSignature)).size).toBe(1);
  });

  it('lets one of a user’s two actions claim at a time: the other is action_in_flight', async () => {
    const user = await newUser(client(0));
    const mom = await newContact(client(0), user, 'Mom');
    const send = await createProposal(client(0), user.id, sendProposal(mom));
    await recordIssuedTransaction(client(0), user.id, send.id, issued(1));
    const swap = await createProposal(client(0), user.id, swapProposal());
    await recordIssuedTransaction(client(0), user.id, swap.id, {
      ...issued(2),
      orderRequestId: 'race-order',
      minOutputAmount: '60000000',
    });
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.proposals:${user.id}`}, 0))`,
    );
    const claimOf = (n: number, id: string, hash: number) =>
      client(n).begin((tx) =>
        claimProposal(tx, user.id, id, signature(`action ${String(n)}`), {
          messageHash: issued(hash).messageHash,
          lastValidBlockHeight: issued(hash).lastValidBlockHeight,
        }),
      );
    const calls = [claimOf(1, send.id, 1), claimOf(2, swap.id, 2)];
    expect(
      await waitForBlocked(database.owner, 2),
      'claims never both blocked on the user lock',
    ).toBe(true);
    await gate.release();
    const outcomes = await settle(calls);
    expect(outcomes.sort()).toEqual(['action_in_flight', 'ok']);
    const rows = await database.owner`
      select count(*)::int as n from voxsol.proposals
      where user_id = ${user.id} and status = 'submitted'
    `;
    expect(Number(rows[0]?.n)).toBe(1);
  });

  it('takes the user’s proposals lock before the audit lock when creating a proposal', async () => {
    const user = await newUser(client(0));
    const overdue = await createProposal(client(0), user.id, swapProposal());
    // An overdue proposal, so the create expires it and appends its audit entry.
    await database.owner`
      alter table voxsol.proposals disable trigger proposals_check_transition
    `;
    await database.owner`
      update voxsol.proposals set created_at = created_at - interval '11 minutes',
        expires_at = expires_at - interval '11 minutes'
      where id = ${overdue.id}
    `;
    await database.owner`alter table voxsol.proposals enable trigger proposals_check_transition`;
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.proposals:${user.id}`}, 0))`,
    );
    const creating = createProposal(client(1), user.id, swapProposal());
    expect(await waitForBlocked(database.owner, 1), 'the create never blocked').toBe(true);
    // Blocked on the proposals lock, it must hold nothing of the audit chain yet.
    const free = await database.owner.begin(
      (tx) => tx`
        select pg_try_advisory_xact_lock(hashtextextended(${`voxsol.audit:${user.id}`}, 0)) as free
      `,
    );
    await gate.release();
    await creating;
    expect(free[0]?.free).toBe(true);
  });

  it('records at most 20 transactions for one send when the last place is raced', async () => {
    const { userId, id } = await nineteenIssued();
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.proposals where id = ${id} for update`,
    );
    const calls = clients.map((c, i) => recordIssuedTransaction(c, userId, id, issued(100 + i)));
    expect(
      await waitForBlocked(database.owner, CONTENDERS),
      'issues never all blocked on the proposal row',
    ).toBe(true);
    await gate.release();
    const outcomes = await settle(calls);
    expect(count(outcomes, 'ok')).toBe(1);
    expect(count(outcomes, 'conflict')).toBe(CONTENDERS - 1);
    expect(await issuedCount(id)).toBe(20);
  });

  it.each(['repeatable read', 'serializable'])(
    'records at most 20 for one send when the last place is raced at %s',
    async (level) => {
      const { userId, id } = await nineteenIssued();
      const gate = await database.hold(
        (tx) => tx`select 1 from voxsol.proposals where id = ${id} for update`,
      );
      const calls = clients.map((c, i) =>
        c.begin(`isolation level ${level}`, (tx) =>
          recordIssuedTransaction(tx, userId, id, issued(200 + i)),
        ),
      );
      expect(
        await waitForBlocked(database.owner, CONTENDERS),
        'issues never all blocked on the proposal row',
      ).toBe(true);
      await gate.release();
      const outcomes = await settle(calls);
      expect(count(outcomes, 'ok')).toBe(1);
      expect(await issuedCount(id)).toBe(20);
    },
  );

  it('keeps one unbroken audit chain when many appends for one user arrive together', async () => {
    const user = await newUser(client(0));
    const gate = await database.hold((tx) => tx`select voxsol.lock_audit_chain(${user.id})`);
    const calls = clients.map((c, i) =>
      appendAudit(c, user.id, {
        kind: 'signature',
        proposalId: null,
        data: { signature: signature(`race-${String(i)}`) },
      }),
    );
    expect(
      await waitForBlocked(database.owner, CONTENDERS),
      'appends never all blocked on the chain lock',
    ).toBe(true);
    await gate.release();
    const appended = await Promise.all(calls);
    expect(appended.map((row) => Number(row.seq)).sort((a, b) => a - b)).toEqual(
      Array.from({ length: CONTENDERS }, (_, i) => i + 1),
    );
    expect(await verifyAuditChain(client(0), user.id)).toMatchObject({
      ok: true,
      length: CONTENDERS,
    });
  });

  it('gives the last use of an invite to exactly one of many users', async () => {
    const invite = await createInvite(client(0), {
      note: 'Race',
      maxUses: 1,
      expiresAt: new Date('2999-01-01T00:00:00.000Z'),
    });
    const users = await Promise.all(clients.map((c) => newUser(c)));
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.invites where id = ${invite.inviteId} for update`,
    );
    const calls = clients.map((c, i) => redeemInvite(c, users[i]?.id ?? '', invite.code));
    expect(
      await waitForBlocked(database.owner, CONTENDERS),
      'redemptions never all blocked on the invite',
    ).toBe(true);
    await gate.release();
    const outcomes = await settle(calls);
    expect(count(outcomes, 'ok')).toBe(1);
    expect(count(outcomes, 'invite_used_up')).toBe(CONTENDERS - 1);
  });

  it('lands exactly one of two address book changes signed with the same number', async () => {
    const user = await newUser(client(0));
    const gate = await database.hold((tx) => tx`select voxsol.lock_address_book(${user.id})`);
    const fromPhone = verifiedContactChange(changeFields(user, 1, 'add', 'Mom'));
    const fromLaptop = verifiedContactChange(changeFields(user, 1, 'add', 'Dad'));
    const calls = [
      applyContactChange(client(1), user.id, fromPhone),
      applyContactChange(client(2), user.id, fromLaptop),
    ];
    expect(
      await waitForBlocked(database.owner, 2),
      'changes never both blocked on the book lock',
    ).toBe(true);
    await gate.release();
    const outcomes = await settle(calls);
    expect(outcomes.sort()).toEqual(['contact_change_out_of_order', 'ok']);
    const book = await getAddressBook(client(0), user.id);
    expect([book.contacts.length, book.latest?.changeNumber]).toEqual([1, 1]);
  });

  it('lets no more calls through the daily limit than fit, when many arrive at once', async () => {
    const user = await newUser(client(0));
    await setSpent('day', SPEND_RULES.dailyLimit - 2 * LONGEST_TTS, user.id);
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.spend_daily where user_id = ${user.id} for update`,
    );
    const calls = clients.map((c) => reserveSpend(c, user.id, TTS));
    expect(
      await waitForBlocked(database.owner, CONTENDERS),
      'reservations never all blocked on the day',
    ).toBe(true);
    await gate.release();
    const outcomes = await reservations(calls);
    expect(count(outcomes, 'reserved')).toBe(2);
    expect(count(outcomes, 'daily_limit')).toBe(CONTENDERS - 2);
    expect((await readSpendStanding(client(0), user.id)).daySpent).toBe(SPEND_RULES.dailyLimit);
  });

  it('lets no more calls through the monthly budget than fit, from many users at once', async () => {
    const was = await monthSpent();
    try {
      await setSpent('month', SPEND_RULES.monthlyBudget - 3 * LONGEST_TTS);
      const users = await Promise.all(clients.map((c) => newUser(c)));
      const gate = await database.hold(
        (tx) => tx`
          select 1 from voxsol.spend_monthly m, voxsol.spend_period(voxsol.clock()) p
          where m.month = p.month for update of m
        `,
      );
      const calls = clients.map((c, i) => reserveSpend(c, users[i]?.id ?? '', TTS));
      expect(
        await waitForBlocked(database.owner, CONTENDERS),
        'reservations never all blocked on the month',
      ).toBe(true);
      await gate.release();
      const outcomes = await reservations(calls);
      expect(count(outcomes, 'reserved')).toBe(3);
      expect(count(outcomes, 'monthly_budget')).toBe(CONTENDERS - 3);
      expect(await monthSpent()).toBe(SPEND_RULES.monthlyBudget);
    } finally {
      await setSpent('month', was);
    }
  });

  it.each(['repeatable read', 'serializable'])(
    'never passes the daily limit when the reservations run at %s',
    async (level) => {
      const user = await newUser(client(0));
      await setSpent('day', SPEND_RULES.dailyLimit - 2 * LONGEST_TTS, user.id);
      const gate = await database.hold(
        (tx) => tx`select 1 from voxsol.spend_daily where user_id = ${user.id} for update`,
      );
      const calls = clients.map((c) =>
        c.begin(`isolation level ${level}`, (tx) => reserveSpend(tx, user.id, TTS)),
      );
      expect(
        await waitForBlocked(database.owner, CONTENDERS),
        'reservations never all blocked on the day',
      ).toBe(true);
      await gate.release();
      const outcomes = await reservations(calls);
      expect(count(outcomes, 'reserved')).toBeGreaterThanOrEqual(1);
      expect(count(outcomes, 'reserved')).toBeLessThanOrEqual(2);
      const standing = await readSpendStanding(client(0), user.id);
      expect(standing.daySpent).toBeLessThanOrEqual(SPEND_RULES.dailyLimit);
    },
  );

  it('settles a call exactly once when two settles arrive together', async () => {
    const user = await newUser(client(0));
    const reservation = await reserveSpend(client(0), user.id, TTS);
    if (reservation.outcome !== 'reserved') throw new Error('not reserved');
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.spend_daily where user_id = ${user.id} for update`,
    );
    const calls = [1, 2].map((n) => settleSpend(client(n), user.id, reservation.callId, 0));
    expect(await waitForBlocked(database.owner, 2), 'settles never both blocked on the day').toBe(
      true,
    );
    await gate.release();
    const outcomes = await settle(calls);
    expect(outcomes.sort()).toEqual(['invalid_input', 'ok']);
    expect((await readSpendStanding(client(0), user.id)).daySpent).toBe(0);
  });
});
