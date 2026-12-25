import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../src/audit/audit-log.ts';
import {
  beginAgentLink,
  cancelAgentRequest,
  createAgentRequest,
  declineAgentRequest,
  expireAllAgentRequests,
  linkAgentRequest,
  listGrantAgentRequests,
  listInboxRequests,
  listSendSwapActivity,
  pauseAgentRequests,
  pruneAgentRequests,
  readAgentInbox,
  readAgentPause,
  resumeAgentRequests,
  userCanPropose,
} from '../src/index.ts';
import { applyContactChange } from '../src/contacts/contacts.ts';
import { verifiedContactChange } from '../src/contacts/contact-change.ts';
import { eraseUser } from '../src/users/erase.ts';
import { oauthStore } from '../src/oauth/oauth-store.ts';
import { pruneOAuth } from '../src/oauth/oauth-apps.ts';
import { toDbError } from '../src/errors.ts';
import { recordLedgerEntry } from '../src/ledger/ledger.ts';
import type { NewLedgerEntry } from '../src/ledger/ledger-input.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { ageAgentRequest, ageProposal, dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  changeFields,
  expectDbError,
  newContact,
  newUser,
  nextChange,
  sendProposal,
  signature,
  SOL_MINT,
  swapProposal,
  USDC_MINT,
} from './support/fixtures.ts';
import { ASKED_SWAP, askedProposal, proposeGrant } from './support/grants.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function proposalCount(userId: string): Promise<number> {
  const rows = await database.app<{ n: string }[]>`
    select count(*)::text as n from voxsol.proposals where user_id = ${userId}
  `;
  return Number(rows[0]?.n);
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

async function auditText(userId: string): Promise<string> {
  const rows = await database.app<{ data: unknown }[]>`
    select data from voxsol.audit_log where user_id = ${userId} order by seq
  `;
  return JSON.stringify(rows.map((row) => row.data));
}

describe('createAgentRequest', () => {
  it('a request is not a proposal and a different plan does not link', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const before = await dbNow(database);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(created.contactEnding).toBeNull();
    const times = await database.app<{ created_at: Date; expires_at: Date }[]>`
      select created_at, expires_at from voxsol.agent_requests where id = ${created.id}
    `;
    const createdAt = times[0]?.created_at;
    const expiresAt = times[0]?.expires_at;
    if (createdAt === undefined || expiresAt === undefined) throw new Error('row missing');
    expect(expiresAt.getTime() - createdAt.getTime()).toBe(10 * 60 * 1000);
    expectBetween(createdAt, before, await dbNow(database));
    expect(await proposalCount(user.id)).toBe(0);
    const wrong = { ...ASKED_SWAP, amount: '10.0' };
    const gate = await database.app.begin((tx) => beginAgentLink(tx, user.id, created.id, wrong));
    expect(gate).toBe('mismatch');
    expect(await proposalCount(user.id)).toBe(0);
    const row = await database.app<{ proposal_id: string | null }[]>`
      select proposal_id from voxsol.agent_requests where id = ${created.id}
    `;
    expect(row[0]?.proposal_id).toBeNull();
  });

  it('the audit chain records the typed ask and not the contact name', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const mom = await newContact(database.app, user, 'Priya');
    const created = await createAgentRequest(database.app, user.id, {
      kind: 'send',
      token: 'USDC',
      amount: '200',
      unit: 'inr',
      contactId: mom.id,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(created.contactEnding).toBe(mom.address.slice(-4));
    const text = await auditText(user.id);
    expect(text).not.toContain('Priya');
    expect(text).not.toContain(mom.address);
    expect(text).toContain('"requestKind":"send"');
    expect(text).toContain('"amount":"200"');
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true });
    await expectDbError(
      createAgentRequest(database.app, user.id, {
        kind: 'send',
        token: 'USDC',
        amount: 'send it all',
        unit: 'token',
        contactId: mom.id,
        grantId: grant.id,
        clientName: 'Claude',
      }),
      'invalid_input',
    );
  });

  it('refuses a fourth waiting request, an eleventh in an hour, a pause, and a dead grant', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const ask = () =>
      createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: grant.id,
        clientName: 'Claude',
      });
    const first = await ask();
    await ask();
    await ask();
    await expectDbError(ask(), 'agent_request_limit_pending');
    await database.app.begin(async (tx) => {
      expect(await beginAgentLink(tx, user.id, first.id, ASKED_SWAP)).toBe('ready');
      const proposal = await createProposal(tx, user.id, askedProposal());
      expect(proposal.source).toBe('mcp');
      expect(await linkAgentRequest(tx, user.id, first.id, proposal.id)).toBe('linked');
    });
    const fourth = await ask();
    expect(fourth.id).not.toBe(first.id);
    expect(await listInboxRequests(database.app, user.id)).toHaveLength(3);
    for (let made = 4; made < 10; made += 1) {
      const [waiting] = await listInboxRequests(database.app, user.id);
      if (waiting === undefined) throw new Error('inbox empty');
      expect(await declineAgentRequest(database.app, user.id, waiting.id)).toBe('declined');
      await ask();
    }
    for (const waiting of await listInboxRequests(database.app, user.id)) {
      expect(await declineAgentRequest(database.app, user.id, waiting.id)).toBe('declined');
    }
    await expectDbError(ask(), 'agent_request_limit_hourly');
    const readOnly = await proposeGrant(database.app, user.id, ['read']);
    await expectDbError(
      createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: readOnly.id,
        clientName: 'Claude',
      }),
      'not_found',
    );
  });

  it('the caps and the pause cannot be lifted by a request', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const waiting = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await pauseAgentRequests(database.app, user.id, 'client');
    expect(await readAgentPause(database.app, user.id)).toBe('client');
    const inbox = await listInboxRequests(database.app, user.id);
    expect(inbox).toEqual([]);
    const still = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${waiting.id}
    `;
    expect(still[0]?.status).toBe('cancelled');
    await pauseAgentRequests(database.app, user.id, 'user');
    expect(await readAgentPause(database.app, user.id)).toBe('client');
    const pauses = await database.app<{ n: string }[]>`
      select count(*)::text as n from voxsol.audit_log
      where user_id = ${user.id} and kind = 'agent_pause'
    `;
    expect(pauses[0]?.n).toBe('1');
    await expectDbError(
      createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: grant.id,
        clientName: 'Claude',
      }),
      'agent_paused',
    );
    expect(
      await outcome(() => database.app`delete from voxsol.agent_pauses where user_id = ${user.id}`),
    ).toBe('permission_denied');
    expect(await resumeAgentRequests(database.app, user.id)).toBe(true);
    expect(await readAgentPause(database.app, user.id)).toBeNull();
    expect(await resumeAgentRequests(database.app, user.id)).toBe(false);
    const again = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(again.contactEnding).toBeNull();
  });

  it('rolls the pause and its cancels back together', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const waiting = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await expect(
      database.app.begin(async (tx) => {
        await pauseAgentRequests(tx, user.id, 'user');
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await readAgentPause(database.app, user.id)).toBeNull();
    const status = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${waiting.id}
    `;
    expect(status[0]?.status).toBe('pending');
  });

  it('refuses a send to a removed contact and hides another user', async () => {
    const user = await newUser(database.app);
    const other = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const mom = await newContact(database.app, user, 'Mom');
    const theirs = await newContact(database.app, other, 'Mom');
    await expectDbError(
      createAgentRequest(database.app, user.id, {
        kind: 'send',
        token: 'USDC',
        amount: '1',
        unit: 'token',
        contactId: theirs.id,
        grantId: grant.id,
        clientName: 'Claude',
      }),
      'contact_not_found',
    );
    const removal = changeFields(user, await nextChange(database.app, user), 'remove', 'Mom');
    await applyContactChange(database.app, user.id, verifiedContactChange(removal));
    await expectDbError(
      createAgentRequest(database.app, user.id, {
        kind: 'send',
        token: 'USDC',
        amount: '1',
        unit: 'token',
        contactId: mom.id,
        grantId: grant.id,
        clientName: 'Claude',
      }),
      'contact_not_found',
    );
    expect(await listInboxRequests(database.app, other.id)).toEqual([]);
    expect(await userCanPropose(database.app, other.id)).toBe(false);
    expect(await userCanPropose(database.app, user.id)).toBe(true);
  });
});

describe('linking and expiry', () => {
  it('links one matching proposal and refuses a second review', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const mom = await newContact(database.app, user, 'Asha');
    const created = await createAgentRequest(database.app, user.id, {
      kind: 'send',
      token: 'USDC',
      amount: '1.5',
      unit: 'token',
      contactId: mom.id,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const match = {
      kind: 'send' as const,
      token: 'USDC' as const,
      amount: '1.5',
      unit: 'token' as const,
      contactId: mom.id,
    };
    await database.app.begin(async (tx) => {
      expect(await beginAgentLink(tx, user.id, created.id, match)).toBe('ready');
      const proposal = await createProposal(tx, user.id, sendProposal(mom));
      expect(await linkAgentRequest(tx, user.id, created.id, proposal.id)).toBe('linked');
    });
    expect(await listInboxRequests(database.app, user.id)).toEqual([]);
    const listed = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(listed.map((row) => row.id)).toContain(created.id);
    expect(JSON.stringify(listed)).not.toContain('Asha');
    expect(JSON.stringify(listed)).not.toContain(mom.address);
    const second = await database.app.begin((tx) => beginAgentLink(tx, user.id, created.id, match));
    expect(second).toBe('answered');
    expect(await proposalCount(user.id)).toBe(1);
    expect(await declineAgentRequest(database.app, user.id, created.id)).toBe('gone');
    expect(await cancelAgentRequest(database.app, user.id, grant.id, created.id)).toBe('too_late');
    const afterCancel = await database.app<{ status: string; proposal_id: string | null }[]>`
      select status, proposal_id from voxsol.agent_requests where id = ${created.id}
    `;
    expect(afterCancel[0]?.status).toBe('pending');
    expect(afterCancel[0]?.proposal_id).not.toBeNull();
  });

  it('does not link an ask while the app is paused, and links it once the pause lifts', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const paused = await database.app.begin((tx) =>
      beginAgentLink(tx, user.id, created.id, ASKED_SWAP, true),
    );
    expect(paused).toBe('paused');
    expect(await listInboxRequests(database.app, user.id)).toHaveLength(1);
    const open = await database.app.begin((tx) =>
      beginAgentLink(tx, user.id, created.id, ASKED_SWAP, false),
    );
    expect(open).toBe('ready');
  });

  it('expires by the database clock, and the app cannot write the time or delete', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(
      await outcome(
        () =>
          database.app`update voxsol.agent_requests set created_at = voxsol.clock() where id = ${created.id}`,
      ),
    ).toBe('permission_denied');
    expect(
      await outcome(
        () =>
          database.app`update voxsol.agent_requests set status = 'expired' where id = ${created.id}`,
      ),
    ).toBe('invalid_transition');
    expect(
      await outcome(() => database.app`delete from voxsol.agent_requests where id = ${created.id}`),
    ).toBe('permission_denied');
    await ageAgentRequest(database, created.id, 11);
    expect(
      await database.app.begin((tx) => beginAgentLink(tx, user.id, created.id, ASKED_SWAP)),
    ).toBe('expired');
    expect(await expireAllAgentRequests(database.app)).toBe(1);
    const status = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${created.id}
    `;
    expect(status[0]?.status).toBe('expired');
    const noted = await database.app<{ data: unknown }[]>`
      select data from voxsol.audit_log where user_id = ${user.id} and kind = 'agent_expired'
    `;
    expect([...noted]).toEqual([{ data: { requestId: created.id, requestKind: 'swap' } }]);
    expect(await verifyAuditChain(database.app, user.id)).toMatchObject({ ok: true });
  });

  it('keeps a request when its grant is pruned, and drops old decided rows only', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const kept = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const old = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(await declineAgentRequest(database.app, user.id, old.id)).toBe('declined');
    await ageAgentRequest(database, old.id, 31 * 24 * 60);
    await database.asOwner(
      (sql) => sql`
        update voxsol.oauth_grants
        set expires_at = voxsol.clock() - interval '31 days'
        where id = ${grant.id}
      `,
    );
    expect(await pruneOAuth(database.app)).toBeGreaterThan(0);
    const afterGrant = await database.app<{ grant_id: string | null; client_name: string }[]>`
      select grant_id, client_name from voxsol.agent_requests where id = ${kept.id}
    `;
    expect(afterGrant[0]).toEqual({ grant_id: null, client_name: 'Claude' });
    expect(await pruneAgentRequests(database.app)).toBe(1);
    await ageAgentRequest(database, kept.id, 31 * 24 * 60);
    expect(await pruneAgentRequests(database.app)).toBe(0);
    expect(await expireAllAgentRequests(database.app)).toBe(1);
    expect(await pruneAgentRequests(database.app)).toBeGreaterThanOrEqual(1);
    const left = await database.app<{ n: string }[]>`
      select count(*)::text as n from voxsol.agent_requests where user_id = ${user.id}
    `;
    expect(left[0]?.n).toBe('0');
  });

  it('leaves no request or pause behind when the user is erased', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await pauseAgentRequests(database.app, user.id, 'user');
    await database.asOwner((sql) => eraseUser(sql, user.id));
    const left = await database.asOwner(
      (sql) => sql<{ n: string }[]>`
        select (
          (select count(*) from voxsol.agent_requests where user_id = ${user.id})
          + (select count(*) from voxsol.agent_pauses where user_id = ${user.id})
        )::text as n
      `,
    );
    expect(left[0]?.n).toBe('0');
  });

  it('leaves a linked ask alone when it is overdue, paused or cancelled', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await database.app.begin(async (tx) => {
      expect(await beginAgentLink(tx, user.id, created.id, ASKED_SWAP)).toBe('ready');
      const proposal = await createProposal(tx, user.id, askedProposal());
      expect(await linkAgentRequest(tx, user.id, created.id, proposal.id)).toBe('linked');
    });
    await pauseAgentRequests(database.app, user.id, 'user');
    expect(await readAgentPause(database.app, user.id)).toBe('user');
    await ageAgentRequest(database, created.id, 11);
    expect(await expireAllAgentRequests(database.app)).toBe(0);
    expect(await cancelAgentRequest(database.app, user.id, grant.id, created.id)).toBe('too_late');
    const row = await database.app<{ status: string; proposal_id: string | null }[]>`
        select status, proposal_id from voxsol.agent_requests where id = ${created.id}
      `;
    expect(row[0]?.status).toBe('pending');
    expect(row[0]?.proposal_id).not.toBeNull();
    const audits = await database.app<{ n: string }[]>`
        select count(*)::text as n from voxsol.audit_log
        where user_id = ${user.id} and kind in ('agent_expired', 'agent_cancelled')
      `;
    expect(audits[0]?.n).toBe('0');
  });

  it('calls an overdue unlinked ask expired before housekeeping marks it', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await ageAgentRequest(database, created.id, 11);
    const listed = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(listed.find((row) => row.id === created.id)).toMatchObject({
      status: 'expired',
      secondsLeft: null,
    });
    const stored = await database.app<{ status: string }[]>`
        select status from voxsol.agent_requests where id = ${created.id}
      `;
    expect(stored[0]?.status).toBe('pending');
  });

  it('prunes a linked ask after 30 days and keeps one that is still only waiting', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const linked = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const waiting = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    await database.app.begin(async (tx) => {
      expect(await beginAgentLink(tx, user.id, linked.id, ASKED_SWAP)).toBe('ready');
      const proposal = await createProposal(tx, user.id, askedProposal());
      expect(await linkAgentRequest(tx, user.id, linked.id, proposal.id)).toBe('linked');
    });
    await ageAgentRequest(database, linked.id, 31 * 24 * 60);
    await ageAgentRequest(database, waiting.id, 31 * 24 * 60);
    await pruneAgentRequests(database.app);
    const left = await database.app<{ id: string }[]>`
        select id from voxsol.agent_requests where user_id = ${user.id}
      `;
    expect(left.map((row) => row.id)).toEqual([waiting.id]);
  });

  it('lets only the connection that asked cancel, and only what still waits', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const other = await proposeGrant(database.app, user.id);
    const ask = () =>
      createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: other.id,
        clientName: 'Claude',
      });
    const waiting = await ask();
    const lapsed = await ask();
    await ageAgentRequest(database, lapsed.id, 11);
    const cancel = (grantId: string, id: string) =>
      cancelAgentRequest(database.app, user.id, grantId, id);
    expect(await cancel(grant.id, waiting.id)).toBe('not_waiting');
    expect(await cancel(other.id, lapsed.id)).toBe('not_waiting');
    expect(await cancel(other.id, waiting.id)).toBe('cancelled');
    expect(await cancel(other.id, waiting.id)).toBe('not_waiting');
    await pauseAgentRequests(database.app, user.id, 'user');
    const rows = await database.app<{ id: string; status: string }[]>`
      select id, status from voxsol.agent_requests where user_id = ${user.id}
    `;
    const statusOf = (id: string) => rows.find((row) => row.id === id)?.status;
    expect([statusOf(waiting.id), statusOf(lapsed.id)]).toEqual(['cancelled', 'pending']);
  });

  it('closes a waiting ask when its connection is cut off, not when it is replaced', async () => {
    const user = await newUser(database.app);
    const store = oauthStore(database.app);
    const first = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: first.id,
      clientName: 'Claude',
    });
    const open = () =>
      database.app.begin((tx) => beginAgentLink(tx, user.id, created.id, ASKED_SWAP));
    const second = await proposeGrant(database.app, user.id);
    expect(await open()).toBe('ready');
    expect(await listInboxRequests(database.app, user.id)).toHaveLength(1);
    const late = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: second.id,
      clientName: 'Claude',
    });
    expect(await store.revokeGrantForUser(user.id, second.id)).toBe(true);
    const again = { ...ASKED_SWAP, grantId: second.id, clientName: 'Claude' };
    await expectDbError(createAgentRequest(database.app, user.id, again), 'not_found');
    const inbox = await readAgentInbox(database.app, user.id);
    expect(inbox).toMatchObject({ pausedBy: null, canPropose: false });
    expect(inbox.requests.map((row) => row.id)).toEqual([created.id]);
    const gate = await database.app.begin((tx) => beginAgentLink(tx, user.id, late.id, ASKED_SWAP));
    expect(gate).toBe('gone');
  });

  it('calls a payment nobody approved in time expired, before housekeeping marks it', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const proposal = await database.app.begin(async (tx) => {
      expect(await beginAgentLink(tx, user.id, created.id, ASKED_SWAP)).toBe('ready');
      const made = await createProposal(tx, user.id, askedProposal());
      expect(await linkAgentRequest(tx, user.id, created.id, made.id)).toBe('linked');
      return made;
    });
    const status = async () =>
      (await listGrantAgentRequests(database.app, user.id, grant.id))[0]?.proposalStatus;
    expect(await status()).toBe('pending');
    await ageProposal(database, proposal.id, 11);
    expect(await status()).toBe('expired');
  });

  it('ties an ask to one payment, and leaves an opened ask as it is, whoever writes', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const ask = () =>
      createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: grant.id,
        clientName: 'Claude',
      });
    const [first, second] = [await ask(), await ask()];
    const proposal = await createProposal(database.app, user.id, askedProposal());
    const link = (id: string) =>
      database.app.begin((tx) => linkAgentRequest(tx, user.id, id, proposal.id));
    expect(await link(first.id)).toBe('linked');
    expect(await outcome(() => link(second.id))).not.toBe('succeeded');
    const decline = () =>
      database.asOwner(
        (sql) => sql`
          update voxsol.agent_requests set status = 'declined' where id = ${first.id}
        `,
      );
    await expect(decline()).rejects.toThrow('agent_requests_opened');
  });

  it('counts seconds left with the database clock', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      ...ASKED_SWAP,
      grantId: grant.id,
      clientName: 'Claude',
    });
    expect(created.secondsLeft).toBeGreaterThan(540);
    expect(created.secondsLeft).toBeLessThanOrEqual(600);
    const inbox = await listInboxRequests(database.app, user.id);
    expect(inbox.find((row) => row.id === created.id)?.secondsLeft).toBeGreaterThan(540);
    const listed = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(listed.find((row) => row.id === created.id)?.secondsLeft).toBeGreaterThan(540);
  });
});

describe('listSendSwapActivity', () => {
  it('returns sends and swaps only, with no signature', async () => {
    const user = await newUser(database.app);
    const proposal = await createProposal(database.app, user.id, swapProposal());
    const entry: NewLedgerEntry = {
      signature: signature('agent-activity'),
      kind: 'swap',
      proposalId: proposal.id,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: null,
      movements: [
        { direction: 'out', mint: SOL_MINT, amount: '500000000', usdPrice: null, fiatValue: null },
        { direction: 'in', mint: USDC_MINT, amount: '60000000', usdPrice: null, fiatValue: null },
      ],
    };
    await recordLedgerEntry(database.app, user.id, entry);
    await recordLedgerEntry(database.app, user.id, {
      signature: signature('agent-receive'),
      kind: 'receive',
      proposalId: null,
      status: 'finalized',
      finalizedSlot: '1',
      feeLamports: null,
      valuation: null,
      movements: [
        { direction: 'in', mint: USDC_MINT, amount: '1', usdPrice: null, fiatValue: null },
      ],
    });
    const activity = await listSendSwapActivity(database.app, user.id);
    expect(activity).toHaveLength(1);
    expect(activity[0]).toMatchObject({ kind: 'swap', status: 'submitted', recipientEnding: null });
    expect(JSON.stringify(activity)).not.toContain(signature('agent-activity'));
    const stranger = await newUser(database.app);
    expect(await listSendSwapActivity(database.app, stranger.id)).toEqual([]);
  });
});
