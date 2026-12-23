import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { oauthStore } from '../src/oauth/oauth-store.ts';
import { claimAllowanceSignature, markAllowancePaid } from '../src/agent-requests/claim.ts';
import { createAgentRequest } from '../src/agent-requests/create.ts';
import { beginAgentLink, linkAgentRequest } from '../src/agent-requests/review.ts';
import { guard } from '../src/errors.ts';
import { createProposal, getProposal } from '../src/proposals/proposals.ts';
import { approveProposal } from '../src/proposals/proposal-status.ts';
import { createInvite, redeemInvite } from '../src/invites/invites.ts';
import { eraseUser } from '../src/users/erase.ts';
import { recordFirstUse } from '../src/users/first-use.ts';
import {
  eraseDueUsers,
  keepAccount,
  readDeletionDue,
  requestAccountDeletion,
} from '../src/users/deletion.ts';
import { getUser, upsertUser } from '../src/users/users.ts';
import { getAddressBook } from '../src/contacts/contacts.ts';
import { inTransaction } from '../src/transaction.ts';
import { ageDeletionRequest, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newContact, newUser, signature, swapProposal } from './support/fixtures.ts';
import { ASKED_SWAP, askedProposal, proposeGrant } from './support/grants.ts';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = 'https://voxsol.app/mcp';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function hash(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

async function auditCount(userId: string, kind: string): Promise<number> {
  const [row] = await database.app<{ n: number }[]>`
    select count(*)::int as n from voxsol.audit_log where user_id = ${userId}::uuid and kind = ${kind}
  `;
  return row?.n ?? 0;
}

describe('asking to delete an account', () => {
  it('stamps seven days from the database clock, and a second ask changes nothing', async () => {
    const user = await newUser(database.app);
    const before = await dbNow(database);
    const due = await requestAccountDeletion(database.app, user.id);
    const after = await dbNow(database);
    const stored = await getUser(database.app, user.id);
    expectBetween(stored?.deletionRequestedAt ?? null, before, after);
    expect(due?.getTime()).toBe((stored?.deletionRequestedAt?.getTime() ?? 0) + WEEK_MS);
    expect(await auditCount(user.id, 'deletion_requested')).toBe(1);
    const again = await requestAccountDeletion(database.app, user.id);
    expect(again?.getTime()).toBe(due?.getTime());
    expect((await getUser(database.app, user.id))?.deletionRequestedAt).toEqual(
      stored?.deletionRequestedAt,
    );
    expect(await auditCount(user.id, 'deletion_requested')).toBe(1);
  });

  it('ends what is waiting, and leaves a payment already approved', async () => {
    const user = await newUser(database.app);
    const pending = await createProposal(database.app, user.id, swapProposal());
    const approved = await createProposal(database.app, user.id, swapProposal());
    await approveProposal(database.app, user.id, approved.id);
    const store = oauthStore(database.app);
    const requestHash = hash();
    expect(
      await store.savePendingRequest(
        requestHash,
        {
          clientId: CLIENT,
          clientName: 'Claude',
          redirectUri: REDIRECT,
          state: 'state',
          codeChallenge: CHALLENGE,
          resource: RESOURCE,
          offered: ['read', 'propose'],
          downgraded: false,
        },
        user.id,
        60,
      ),
    ).toBe('saved');
    const code = hash();
    const grant = await store.createGrant(
      {
        userId: user.id,
        clientId: CLIENT,
        clientName: 'Claude',
        redirectUri: REDIRECT,
        scopes: ['read', 'propose'],
        resource: RESOURCE,
        lifetimeSeconds: 90 * 24 * 3600,
      },
      { hash: code, redirectUri: REDIRECT, codeChallenge: CHALLENGE, lifetimeSeconds: 60 },
    );
    expect(await store.redeemCode(code)).toMatchObject({ status: 'ok' });
    const access = hash();
    const refresh = hash();
    expect(
      await store.saveTokens(grant.id, [
        { hash: access, kind: 'access', lifetimeSeconds: 600 },
        { hash: refresh, kind: 'refresh', lifetimeSeconds: 30 * 24 * 3600 },
      ]),
    ).toBe(true);
    const asked = await createAgentRequest(database.app, user.id, {
      kind: 'swap',
      from: 'USDC',
      to: 'SOL',
      amount: '10',
      unit: 'token',
      grantId: grant.id,
      clientName: 'Claude',
    });
    await requestAccountDeletion(database.app, user.id);
    expect((await getProposal(database.app, user.id, pending.id))?.status).toBe('cancelled');
    expect((await getProposal(database.app, user.id, approved.id))?.status).toBe('approved');
    const [grantRow] = await database.app<{ revoked_by: string | null }[]>`
      select revoked_by from voxsol.oauth_grants where id = ${grant.id}::uuid
    `;
    expect(grantRow?.revoked_by).toBe('user');
    const [requestRow] = await database.app<{ taken: boolean }[]>`
      select taken from voxsol.oauth_requests where user_id = ${user.id}::uuid
    `;
    expect(requestRow?.taken).toBe(true);
    const [agentRow] = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${asked.id}::uuid
    `;
    expect(agentRow?.status).toBe('cancelled');
    expect(await auditCount(user.id, 'deletion_requested')).toBe(1);
  });

  it('lets the app write the fact and not the time', async () => {
    const user = await newUser(database.app);
    const write = database.app`
      update voxsol.users
      set ${database.app('deletion_requested_at')} = '2000-01-01'
      where id = ${user.id}::uuid
    `;
    await expect(write).rejects.toThrow(/permission denied/);
  });

  it('puts a chosen time back, and stamps its own when the fact flips', async () => {
    const user = await newUser(database.app);
    await requestAccountDeletion(database.app, user.id);
    const stamped = (await getUser(database.app, user.id))?.deletionRequestedAt;
    await database.asOwner(
      (sql) => sql`
        update voxsol.users
        set deletion_requested_at = deletion_requested_at - interval '1 day'
        where id = ${user.id}::uuid
      `,
    );
    expect((await getUser(database.app, user.id))?.deletionRequestedAt).toEqual(stamped);
    const fresh = await newUser(database.app);
    const before = await dbNow(database);
    await database.asOwner(
      (sql) => sql`
        update voxsol.users
        set deletion_requested = true, deletion_requested_at = '2000-01-01'
        where id = ${fresh.id}::uuid
      `,
    );
    const after = await dbNow(database);
    const chosen = (await getUser(database.app, fresh.id))?.deletionRequestedAt ?? null;
    expect(chosen?.getUTCFullYear()).not.toBe(2000);
    expectBetween(chosen, before, after);
  });
});

/**
 * An ask from Claude is `pending` in the database until it is declined,
 * cancelled or expires, also after it was opened or paid. The database lets
 * only an untouched one be cancelled, and until 24 Dec 2026 the deletion tried
 * to cancel them all, so each of these accounts could not be deleted.
 */
describe('asking to delete an account that has used an ask from Claude', () => {
  async function askedBy(userId: string): Promise<string> {
    const grant = await proposeGrant(database.app, userId);
    const ask = { ...ASKED_SWAP, grantId: grant.id, clientName: 'Claude' };
    return (await createAgentRequest(database.app, userId, ask)).id;
  }

  async function open(userId: string, askId: string): Promise<string> {
    return inTransaction(database.app, async (tx) => {
      expect(await beginAgentLink(tx, userId, askId, ASKED_SWAP)).toBe('ready');
      const proposal = await createProposal(tx, userId, askedProposal());
      expect(await linkAgentRequest(tx, userId, askId, proposal.id)).toBe('linked');
      return proposal.id;
    });
  }

  async function claim(userId: string, askId: string): Promise<string> {
    const sent = signature(`ask:${askId}`);
    expect(await claimAllowanceSignature(database.app, userId, askId, sent, '10000000')).toBe(
      'claimed',
    );
    return sent;
  }

  async function askStatus(askId: string): Promise<string | undefined> {
    const [row] = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${askId}::uuid
    `;
    return row?.status;
  }

  /** The person's own promise: seven days after the ask, nothing of theirs is left. */
  async function expectErased(userId: string): Promise<void> {
    await ageDeletionRequest(database, userId, 'due');
    expect(await eraseDueUsers(database.app, 100)).toMatchObject({ erased: 1, failed: 0 });
    expect(await getUser(database.app, userId)).toBeNull();
    const [left] = await database.app<{ n: number }[]>`
      select count(*)::int as n from voxsol.agent_requests where user_id = ${userId}::uuid
    `;
    expect(left?.n).toBe(0);
  }

  it('cancels one nobody has opened, and says who did', async () => {
    const user = await newUser(database.app);
    const ask = await askedBy(user.id);
    expect(await requestAccountDeletion(database.app, user.id)).not.toBeNull();
    expect(await askStatus(ask)).toBe('cancelled');
    expect(await auditCount(user.id, 'agent_cancelled')).toBe(1);
    await expectErased(user.id);
  });

  it('works after one was opened, and cancels the proposal it opened', async () => {
    const user = await newUser(database.app);
    const ask = await askedBy(user.id);
    const proposal = await open(user.id, ask);
    expect(await requestAccountDeletion(database.app, user.id)).not.toBeNull();
    expect((await getProposal(database.app, user.id, proposal))?.status).toBe('cancelled');
    expect(await auditCount(user.id, 'agent_cancelled')).toBe(0);
    await expectErased(user.id);
  });

  it('works while the allowance is paying one, and lets that payment finish', async () => {
    const user = await newUser(database.app);
    const sent = await claim(user.id, await askedBy(user.id));
    expect(await requestAccountDeletion(database.app, user.id)).not.toBeNull();
    expect(await markAllowancePaid(database.app, user.id, sent)).toBe('marked');
    await expectErased(user.id);
  });

  it('works after the allowance paid one', async () => {
    const user = await newUser(database.app);
    const sent = await claim(user.id, await askedBy(user.id));
    expect(await markAllowancePaid(database.app, user.id, sent)).toBe('marked');
    expect(await requestAccountDeletion(database.app, user.id)).not.toBeNull();
    await expectErased(user.id);
  });
});

describe('keeping an account', () => {
  it('clears the ask, writes one audit entry, and a second keep does nothing', async () => {
    const user = await newUser(database.app);
    expect(await keepAccount(database.app, user.id)).toBe(false);
    await requestAccountDeletion(database.app, user.id);
    expect(await keepAccount(database.app, user.id)).toBe(true);
    expect((await getUser(database.app, user.id))?.deletionRequestedAt).toBeNull();
    expect(await auditCount(user.id, 'deletion_kept')).toBe(1);
    expect(await keepAccount(database.app, user.id)).toBe(false);
    expect(await auditCount(user.id, 'deletion_kept')).toBe(1);
  });
});

describe('erasing accounts that are due', () => {
  it('refuses the app erase_user, and a batch that is not between 1 and 100', async () => {
    const user = await newUser(database.app);
    await expect(database.app`select voxsol.erase_user(${user.id}::uuid)`).rejects.toThrow(
      /permission denied/,
    );
    await expectDbError(
      guard(() => database.app`select voxsol.erase_due_users(${0})`),
      'invalid_input',
    );
    await expectDbError(
      guard(() => database.app`select voxsol.erase_due_users(${101})`),
      'invalid_input',
    );
  });

  it('forgets who a single-use invite was for, and leaves a group invite’s note', async () => {
    const expiresAt = new Date('2999-01-01T00:00:00.000Z');
    const single = await createInvite(database.app, { note: 'Rohit', maxUses: 1, expiresAt });
    const group = await createInvite(database.app, {
      note: 'Lucknow testers',
      maxUses: 5,
      expiresAt,
    });
    const rohit = await newUser(database.app);
    const tester = await newUser(database.app);
    await redeemInvite(database.app, rohit.id, single.code);
    await redeemInvite(database.app, tester.id, group.code);
    for (const user of [rohit, tester]) {
      await requestAccountDeletion(database.app, user.id);
      await ageDeletionRequest(database, user.id, 'due');
    }
    expect((await eraseDueUsers(database.app, 100)).erased).toBe(2);
    const notes = await database.app<{ id: string; note: string }[]>`
      select id::text, note from voxsol.invites where id in (${single.inviteId}::uuid, ${group.inviteId}::uuid)
    `;
    expect(Object.fromEntries(notes.map((row) => [row.id, row.note]))).toEqual({
      [single.inviteId]: 'deleted account',
      [group.inviteId]: 'Lucknow testers',
    });
  });

  it('erases nobody who never asked, and nobody a minute short of seven days', async () => {
    const never = await newUser(database.app);
    const early = await newUser(database.app);
    await requestAccountDeletion(database.app, early.id);
    await ageDeletionRequest(database, early.id, 'too_soon');
    expect((await eraseDueUsers(database.app, 100)).erased).toBe(0);
    expect(await getUser(database.app, never.id)).not.toBeNull();
    expect(await getUser(database.app, early.id)).not.toBeNull();
  });

  it('erases a user exactly seven days on, and leaves another user alone', async () => {
    const due = await newUser(database.app);
    const other = await newUser(database.app);
    const otherProposal = await createProposal(database.app, other.id, swapProposal());
    await newContact(database.app, due, 'Mom');
    await requestAccountDeletion(database.app, due.id);
    await ageDeletionRequest(database, due.id, 'due');
    expect(await readDeletionDue(database.app, due.id)).not.toBeNull();
    expect((await eraseDueUsers(database.app, 100)).erased).toBe(1);
    expect(await getUser(database.app, due.id)).toBeNull();
    expect(await getUser(database.app, other.id)).not.toBeNull();
    expect((await getProposal(database.app, other.id, otherProposal.id))?.status).toBe('pending');
  });

  it('does not erase someone who changed their mind after the seven days', async () => {
    const user = await newUser(database.app);
    await requestAccountDeletion(database.app, user.id);
    await ageDeletionRequest(database, user.id, 'due');
    expect(await keepAccount(database.app, user.id)).toBe(true);
    expect((await eraseDueUsers(database.app, 100)).erased).toBe(0);
    expect((await getUser(database.app, user.id))?.deletionRequestedAt).toBeNull();
  });

  it('continues with the next user when one erasure fails', async () => {
    const blocked = await newUser(database.app);
    const other = await newUser(database.app);
    await requestAccountDeletion(database.app, blocked.id);
    await requestAccountDeletion(database.app, other.id);
    await ageDeletionRequest(database, blocked.id, 'due');
    await ageDeletionRequest(database, other.id, 'due');
    await database.asOwner(async (sql) => {
      await sql`
        create function voxsol.block_named_user()
        returns trigger
        language plpgsql
        as $fn$
        begin
          if current_setting('voxsol.block_erase', true) is not null
            and old.id::text = current_setting('voxsol.block_erase', true) then
            raise exception using errcode = 'VX008', message = 'blocked';
          end if;
          return old;
        end
        $fn$
      `;
      await sql`
        create trigger block_named_user
        before delete on voxsol.users
        for each row execute function voxsol.block_named_user()
      `;
      await sql`select set_config('voxsol.block_erase', ${blocked.id}, false)`;
    });
    try {
      // Counted, never named, and still first in line for the next call.
      expect(await eraseDueUsers(database.app, 100)).toEqual({ erased: 1, failed: 1, overdue: 0 });
      expect(await getUser(database.app, blocked.id)).not.toBeNull();
      expect(await getUser(database.app, other.id)).toBeNull();
      await database.asOwner(async (sql) => {
        await sql`alter table voxsol.users disable trigger users_stamp`;
        await sql`
          update voxsol.users set deletion_requested_at = voxsol.clock() - interval '9 days'
          where id = ${blocked.id}::uuid
        `;
        await sql`alter table voxsol.users enable trigger users_stamp`;
      });
      // More than 8 days past the ask: the job raises the alarm on this.
      expect(await eraseDueUsers(database.app, 100)).toEqual({ erased: 0, failed: 1, overdue: 1 });
    } finally {
      await database.asOwner(async (sql) => {
        await sql`drop trigger if exists block_named_user on voxsol.users`;
        await sql`drop function if exists voxsol.block_named_user()`;
        await sql`select set_config('voxsol.block_erase', '', false)`;
      });
    }
  });
  it('erases a due account that sits behind ten that keep failing', async () => {
    const blockers = await Promise.all(Array.from({ length: 10 }, () => newUser(database.app)));
    const due = await newUser(database.app);
    for (const user of blockers) await requestAccountDeletion(database.app, user.id);
    await requestAccountDeletion(database.app, due.id);
    await database.asOwner(async (sql) => {
      await sql`alter table voxsol.users disable trigger users_stamp`;
      for (const user of blockers) {
        await sql`
          update voxsol.users
          set deletion_requested_at = voxsol.clock() - interval '20 days'
          where id = ${user.id}::uuid
        `;
      }
      await sql`alter table voxsol.users enable trigger users_stamp`;
    });
    await ageDeletionRequest(database, due.id, 'due');
    const ids = blockers.map((user) => user.id).join(',');
    await database.asOwner(async (sql) => {
      await sql`
        create function voxsol.block_listed_users()
        returns trigger
        language plpgsql
        as $fn$
        begin
          if current_setting('voxsol.block_erase', true) is not null
            and old.id::text = any (string_to_array(current_setting('voxsol.block_erase', true), ','))
          then
            raise exception using errcode = 'VX008', message = 'blocked';
          end if;
          return old;
        end
        $fn$
      `;
      await sql`
        create trigger block_listed_users
        before delete on voxsol.users
        for each row execute function voxsol.block_listed_users()
      `;
      await sql`select set_config('voxsol.block_erase', ${ids}, false)`;
    });
    try {
      await eraseDueUsers(database.app, 10);
      expect(await getUser(database.app, due.id)).toBeNull();
      for (const user of blockers) expect(await getUser(database.app, user.id)).not.toBeNull();
    } finally {
      await database.asOwner(async (sql) => {
        await sql`drop trigger if exists block_listed_users on voxsol.users`;
        await sql`drop function if exists voxsol.block_listed_users()`;
        await sql`select set_config('voxsol.block_erase', '', false)`;
      });
    }
  });
  it('erases exactly most accounts when more than that are due', async () => {
    const due = await Promise.all(Array.from({ length: 4 }, () => newUser(database.app)));
    for (const user of due) await requestAccountDeletion(database.app, user.id);
    for (const user of due) await ageDeletionRequest(database, user.id, 'due');
    expect((await eraseDueUsers(database.app, 2)).erased).toBe(2);
    const left = await Promise.all(due.map((user) => getUser(database.app, user.id)));
    expect(left.filter((user) => user !== null)).not.toHaveLength(0);
  });

  it('returns before the next account once a failing erasure has used a second', async () => {
    const first = await newUser(database.app);
    const slow = await newUser(database.app);
    const behind = await newUser(database.app);
    for (const user of [first, slow, behind]) {
      await requestAccountDeletion(database.app, user.id);
    }
    await database.asOwner(async (sql) => {
      await sql`alter table voxsol.users disable trigger users_stamp`;
      await sql`
        update voxsol.users set deletion_requested_at = voxsol.clock() - interval '90 days'
        where id = ${first.id}::uuid
      `;
      await sql`
        update voxsol.users set deletion_requested_at = voxsol.clock() - interval '89 days'
        where id = ${slow.id}::uuid
      `;
      await sql`
        update voxsol.users set deletion_requested_at = voxsol.clock() - interval '88 days'
        where id = ${behind.id}::uuid
      `;
      await sql`alter table voxsol.users enable trigger users_stamp`;
      await sql`
        create function voxsol.slow_failing_erase()
        returns trigger
        language plpgsql
        set search_path = pg_catalog, pg_temp
        as $fn$
        begin
          if current_setting('voxsol.slow_erase', true) is not null
            and old.id::text = current_setting('voxsol.slow_erase', true) then
            perform pg_catalog.pg_sleep(1.2);
            raise exception using errcode = 'VX008', message = 'slow';
          end if;
          return old;
        end
        $fn$
      `;
      await sql`
        create trigger slow_failing_erase
        before delete on voxsol.users
        for each row execute function voxsol.slow_failing_erase()
      `;
      await sql`select set_config('voxsol.slow_erase', ${slow.id}, false)`;
    });
    try {
      const batch = await eraseDueUsers(database.app, 10);
      expect(batch.erased).toBeGreaterThanOrEqual(1);
      expect(await getUser(database.app, first.id)).toBeNull();
      expect(await getUser(database.app, slow.id)).not.toBeNull();
      expect(await getUser(database.app, behind.id)).not.toBeNull();
    } finally {
      await database.asOwner(async (sql) => {
        await sql`drop trigger if exists slow_failing_erase on voxsol.users`;
        await sql`drop function if exists voxsol.slow_failing_erase()`;
        await sql`select set_config('voxsol.slow_erase', '', false)`;
      });
    }
  }, 20_000);
});

describe('signing in again after erasure', () => {
  it('is a new user, with no first use and an empty address book', async () => {
    const user = await newUser(database.app);
    const wallet = user.walletAddress;
    if (wallet === null) throw new Error('expected a wallet');
    await recordFirstUse(database.app, user.id, {
      wallet,
      termsVersion: '2026-12-02',
      privacyVersion: '2026-12-02',
      signedAt: new Date('2026-12-07T10:00:00.000Z'),
      signature: signature(`first:${user.id}`),
    });
    await newContact(database.app, user, 'Mom');
    await database.asOwner((sql) => eraseUser(sql, user.id));
    const again = await upsertUser(database.app, user.privyUserId);
    expect(again.id).not.toBe(user.id);
    expect(again.adultConfirmedAt).toBeNull();
    expect(again.deletionRequestedAt).toBeNull();
    expect((await getAddressBook(database.app, again.id)).contacts).toEqual([]);
    const [statements] = await database.app<{ n: number }[]>`
      select count(*)::int as n from voxsol.first_use_statements where user_id = ${again.id}::uuid
    `;
    expect(statements?.n).toBe(0);
  });
});
