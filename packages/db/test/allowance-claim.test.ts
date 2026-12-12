import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  beginAgentLink,
  cancelAgentRequest,
  claimAllowanceSignature,
  createAgentRequest,
  createProposal,
  declineAgentRequest,
  expireAllAgentRequests,
  linkAgentRequest,
  listEveryUnpaidAllowanceClaim,
  listGrantAgentRequests,
  listInboxRequests,
  listUnpaidAllowanceClaims,
  markAllowancePaid,
  pauseAgentRequests,
  pruneAgentRequests,
  releaseAllowanceClaim,
  verifyAuditChain,
} from '../src/index.ts';
import { ageAgentRequest, ageAllowanceClaim } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newContact, newUser, signature } from './support/fixtures.ts';
import { ASKED_SWAP, askedProposal, proposeGrant } from './support/grants.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function raised(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const err = error as { code?: string };
    return err.code ?? '';
  }
  return 'ok';
}

async function ask() {
  const user = await newUser(database.app);
  const grant = await proposeGrant(database.app, user.id);
  const created = await createAgentRequest(database.app, user.id, {
    ...ASKED_SWAP,
    grantId: grant.id,
    clientName: 'Claude',
  });
  return { user, grant, created, sig: signature(`claim:${created.id}`) };
}

describe('claimAllowanceSignature', () => {
  it('claims once, and a second signature or a second ask for it is gone', async () => {
    const { user, created, sig } = await ask();
    const other = signature(`other:${created.id}`);
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'already',
    );
    expect(await claimAllowanceSignature(database.app, user.id, created.id, other, '1')).toBe(
      'gone',
    );
    const second = await ask();
    expect(
      await claimAllowanceSignature(database.app, second.user.id, second.created.id, sig, '1'),
    ).toBe('gone');
    expect(await listInboxRequests(database.app, user.id)).toEqual([]);
  });

  it('makes cancel too late, and decline, link, pause and expiry leave it', async () => {
    const { user, grant, created, sig } = await ask();
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    expect(await cancelAgentRequest(database.app, user.id, grant.id, created.id)).toBe('too_late');
    expect(await declineAgentRequest(database.app, user.id, created.id)).toBe('gone');
    const proposal = await createProposal(database.app, user.id, askedProposal());
    expect(
      await database.app.begin((tx) => linkAgentRequest(tx, user.id, created.id, proposal.id)),
    ).toBe('gone');
    // Answered, not gone: the main wallet's form must not invite paying it again.
    expect(
      await database.app.begin((tx) => beginAgentLink(tx, user.id, created.id, ASKED_SWAP)),
    ).toBe('answered');
    await pauseAgentRequests(database.app, user.id, 'user');
    const held = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${created.id}
    `;
    expect(held[0]?.status).toBe('pending');
    const open = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(open[0]).toMatchObject({
      id: created.id,
      secondsLeft: null,
      allowancePaid: false,
      allowanceClaimed: true,
    });
    await ageAgentRequest(database, created.id, 11);
    expect(await expireAllAgentRequests(database.app)).toBe(0);
    const after = await database.app<{ status: string }[]>`
      select status from voxsol.agent_requests where id = ${created.id}
    `;
    expect(after[0]?.status).toBe('pending');
    expect(
      await raised(
        () => database.app`
          update voxsol.agent_requests set status = 'expired' where id = ${created.id}
        `,
      ),
    ).toBe('VX001');
    const listed = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(listed[0]).toMatchObject({
      id: created.id,
      secondsLeft: null,
      allowancePaid: false,
      allowanceClaimed: true,
    });
  });

  it('refuses a link in the trigger, and the paid time is the database clock', async () => {
    const { user, created, sig } = await ask();
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    const proposal = await createProposal(database.app, user.id, askedProposal());
    const linked = await raised(
      () => database.app`
        update voxsol.agent_requests set proposal_id = ${proposal.id} where id = ${created.id}
      `,
    );
    expect(linked).toBe('VX001');
    const stamped = await database.app<{ paid: Date; now: Date }[]>`
      update voxsol.agent_requests
      set allowance_paid_at = voxsol.clock() + interval '1 day'
      where id = ${created.id}
      returning allowance_paid_at as paid, voxsol.clock() as now
    `;
    const row = stamped[0];
    if (row === undefined) throw new Error('the mark was not stored');
    expect(row.paid.getTime()).toBe(row.now.getTime());
    expect(await markAllowancePaid(database.app, user.id, sig)).toBe('already');
    const chain = await verifyAuditChain(database.app, user.id);
    expect(chain.ok).toBe(true);
  });

  it('does not claim an expired, linked, or foreign ask', async () => {
    const { user, created, sig } = await ask();
    await ageAgentRequest(database, created.id, 11);
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe('gone');
    const live = await ask();
    const proposal = await createProposal(database.app, live.user.id, askedProposal());
    expect(
      await database.app.begin((tx) =>
        linkAgentRequest(tx, live.user.id, live.created.id, proposal.id),
      ),
    ).toBe('linked');
    expect(
      await claimAllowanceSignature(database.app, live.user.id, live.created.id, live.sig, '1'),
    ).toBe('gone');
    const stranger = await newUser(database.app);
    const mom = await newContact(database.app, stranger, 'Mom');
    expect(mom.id).not.toBe('');
    expect(
      await claimAllowanceSignature(
        database.app,
        stranger.id,
        live.created.id,
        signature('nope'),
        '1',
      ),
    ).toBe('gone');
  });
});

describe('releasing an allowance claim', () => {
  it('frees a failed signature at once, and a made-up one only after ten minutes', async () => {
    const failed = await ask();
    expect(
      await claimAllowanceSignature(
        database.app,
        failed.user.id,
        failed.created.id,
        failed.sig,
        '1',
      ),
    ).toBe('claimed');
    expect(await releaseAllowanceClaim(database.app, failed.user.id, failed.sig, 'failed')).toBe(
      'released',
    );
    expect(await listInboxRequests(database.app, failed.user.id)).toHaveLength(1);
    const madeUp = await ask();
    expect(
      await claimAllowanceSignature(
        database.app,
        madeUp.user.id,
        madeUp.created.id,
        madeUp.sig,
        '1',
      ),
    ).toBe('claimed');
    expect(await releaseAllowanceClaim(database.app, madeUp.user.id, madeUp.sig, 'absent')).toBe(
      'waiting',
    );
    expect(await listInboxRequests(database.app, madeUp.user.id)).toEqual([]);
    await ageAllowanceClaim(database, madeUp.created.id, 11);
    expect(await releaseAllowanceClaim(database.app, madeUp.user.id, madeUp.sig, 'absent')).toBe(
      'released',
    );
    expect(await listInboxRequests(database.app, madeUp.user.id)).toHaveLength(1);
    const chain = await verifyAuditChain(database.app, madeUp.user.id);
    expect(chain.ok).toBe(true);
    const noted = await database.app<{ kind: string }[]>`
      select kind from voxsol.audit_log
      where user_id = ${madeUp.user.id} and kind = 'allowance_released'
    `;
    expect(noted).toHaveLength(1);
  });

  it('lets a released ask be claimed again and cancelled again', async () => {
    const { user, grant, created, sig } = await ask();
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    expect(await cancelAgentRequest(database.app, user.id, grant.id, created.id)).toBe('too_late');
    expect(await releaseAllowanceClaim(database.app, user.id, sig, 'failed')).toBe('released');
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    expect(await releaseAllowanceClaim(database.app, user.id, sig, 'failed')).toBe('released');
    expect(await cancelAgentRequest(database.app, user.id, grant.id, created.id)).toBe('cancelled');
    expect(await markAllowancePaid(database.app, user.id, sig)).toBe('gone');
  });

  it('expires a released ask whose time has passed', async () => {
    const { user, created, sig } = await ask();
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    await ageAgentRequest(database, created.id, 11);
    await ageAllowanceClaim(database, created.id, 11);
    expect(await releaseAllowanceClaim(database.app, user.id, sig, 'absent')).toBe('released');
    const row = await database.app<{ status: string; signature: string | null }[]>`
      select status, allowance_signature as signature
      from voxsol.agent_requests where id = ${created.id}
    `;
    expect(row[0]).toEqual({ status: 'expired', signature: null });
  });

  it('prunes a claimed ask after 30 days and leaves a waiting one', async () => {
    const claimed = await ask();
    const waiting = await ask();
    expect(
      await claimAllowanceSignature(
        database.app,
        claimed.user.id,
        claimed.created.id,
        claimed.sig,
        '1',
      ),
    ).toBe('claimed');
    await ageAgentRequest(database, claimed.created.id, 30 * 24 * 60);
    await ageAgentRequest(database, waiting.created.id, 30 * 24 * 60);
    expect(await pruneAgentRequests(database.app)).toBe(1);
    const gone = await database.app<{ id: string }[]>`
      select id from voxsol.agent_requests where id = ${claimed.created.id}
    `;
    const kept = await database.app<{ id: string }[]>`
      select id from voxsol.agent_requests where id = ${waiting.created.id}
    `;
    expect(gone).toEqual([]);
    expect(kept).toHaveLength(1);
  });

  it('proves at most three claims from the last hour, and at most fifty in the daily job', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const made: { id: string; sig: string }[] = [];
    for (let index = 0; index < 4; index += 1) {
      const created = await createAgentRequest(database.app, user.id, {
        ...ASKED_SWAP,
        grantId: grant.id,
        clientName: 'Claude',
      });
      const sig = signature(`cap:${created.id}`);
      expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
        'claimed',
      );
      // Eleven minutes expires the ask, so another can be stored, and leaves the claim time recent.
      await ageAgentRequest(database, created.id, 11);
      made.push({ id: created.id, sig });
    }
    const recent = await listUnpaidAllowanceClaims(database.app, user.id);
    expect(recent).toHaveLength(3);
    expect(recent.every((row) => made.some((item) => item.sig === row.signature))).toBe(true);
    for (const item of made) await ageAllowanceClaim(database, item.id, 61);
    expect(await listUnpaidAllowanceClaims(database.app, user.id)).toEqual([]);
    const aged = await listEveryUnpaidAllowanceClaim(database.app);
    const oldest = made.slice(0, 3);
    for (const item of oldest) {
      expect(aged.some((row) => row.signature === item.sig && row.userId === user.id)).toBe(true);
    }
    const newest = made[3];
    if (newest === undefined) throw new Error('four claims');
    expect(aged.some((row) => row.signature === newest.sig)).toBe(false);
    for (let index = 0; index < 51; index += 1) {
      const other = await newUser(database.app);
      const otherGrant = await proposeGrant(database.app, other.id);
      const created = await createAgentRequest(database.app, other.id, {
        ...ASKED_SWAP,
        grantId: otherGrant.id,
        clientName: 'Claude',
      });
      const sig = signature(`pad:${created.id}`);
      expect(await claimAllowanceSignature(database.app, other.id, created.id, sig, '1')).toBe(
        'claimed',
      );
    }
    const job = await listEveryUnpaidAllowanceClaim(database.app);
    expect(job).toHaveLength(50);
    for (const item of oldest) {
      expect(job.some((row) => row.signature === item.sig)).toBe(true);
    }
    expect(job.some((row) => row.signature === newest.sig)).toBe(false);
  });

  it('still proves another user when one user has sixty claims that never prove', async () => {
    const heavy = await newUser(database.app);
    const grant = await proposeGrant(database.app, heavy.id);
    const heavyIds: { id: string; sig: string }[] = [];
    for (let index = 0; index < 60; index += 1) {
      // Ten asks in an hour is the limit, so each ten leave the hour before the next ten.
      if (index > 0 && index % 10 === 0) {
        for (const item of heavyIds.slice(index - 10, index)) {
          await ageAgentRequest(database, item.id, 61);
        }
      }
      const created = await createAgentRequest(database.app, heavy.id, {
        ...ASKED_SWAP,
        grantId: grant.id,
        clientName: 'Claude',
      });
      const sig = signature(`crowd:${created.id}`);
      expect(await claimAllowanceSignature(database.app, heavy.id, created.id, sig, '1')).toBe(
        'claimed',
      );
      // Eleven minutes expires the ask, so another can be stored. The claim time stays.
      await ageAgentRequest(database, created.id, 11);
      heavyIds.push({ id: created.id, sig });
    }
    for (const item of heavyIds) await ageAllowanceClaim(database, item.id, 500);
    const light = await newUser(database.app);
    const lightGrant = await proposeGrant(database.app, light.id);
    const created = await createAgentRequest(database.app, light.id, {
      ...ASKED_SWAP,
      grantId: lightGrant.id,
      clientName: 'Claude',
    });
    const lightSig = signature(`light:${created.id}`);
    expect(await claimAllowanceSignature(database.app, light.id, created.id, lightSig, '1')).toBe(
      'claimed',
    );
    await ageAllowanceClaim(database, created.id, 200);
    const run = await listEveryUnpaidAllowanceClaim(database.app);
    expect(run.filter((row) => row.userId === heavy.id)).toHaveLength(3);
    expect(run.some((row) => row.signature === lightSig && row.userId === light.id)).toBe(true);
  });
});
