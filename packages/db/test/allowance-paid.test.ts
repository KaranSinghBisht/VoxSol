import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimAllowanceSignature,
  createAgentRequest,
  listGrantAgentRequests,
  listInboxRequests,
  markAllowancePaid,
} from '../src/index.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newUser, signature } from './support/fixtures.ts';
import { proposeGrant } from './support/grants.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function raised(run: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await run();
  } catch (error) {
    const err = error as { code?: string; message?: string };
    return { code: err.code ?? '', message: err.message ?? '' };
  }
  return { code: 'ok', message: '' };
}

describe('markAllowancePaid', () => {
  it('counts only what still waits: an ask the allowance took frees its place', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const ask = () =>
      createAgentRequest(database.app, user.id, {
        kind: 'swap',
        from: 'USDC',
        to: 'USDT',
        amount: '1',
        unit: 'token',
        grantId: grant.id,
        clientName: 'Claude',
      });
    const take = async (id: string) => {
      const sig = signature(`took:${id}`);
      expect(await claimAllowanceSignature(database.app, user.id, id, sig, '1')).toBe('claimed');
      return sig;
    };
    const first = await ask();
    const second = await ask();
    await ask();
    expect((await raised(ask)).code).toBe('agent_request_limit_pending');
    // Paid, and on its way: neither is in the inbox, so neither keeps a place.
    await markAllowancePaid(database.app, user.id, await take(first.id));
    await take(second.id);
    await ask();
    await ask();
    expect(await listInboxRequests(database.app, user.id)).toHaveLength(3);
    expect((await raised(ask)).code).toBe('agent_request_limit_pending');
  });

  it('marks a pending ask once, hides it from the inbox, and refuses a second write', async () => {
    const user = await newUser(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const created = await createAgentRequest(database.app, user.id, {
      kind: 'swap',
      from: 'USDC',
      to: 'USDT',
      amount: '1',
      unit: 'token',
      grantId: grant.id,
      clientName: 'Claude',
    });
    const sig = signature(`paid:${created.id}`);
    expect(await markAllowancePaid(database.app, user.id, sig)).toBe('gone');
    expect(await claimAllowanceSignature(database.app, user.id, created.id, sig, '1')).toBe(
      'claimed',
    );
    expect(await markAllowancePaid(database.app, user.id, sig)).toBe('marked');
    expect(await markAllowancePaid(database.app, user.id, sig)).toBe('already');
    expect(await listInboxRequests(database.app, user.id)).toEqual([]);
    const listed = await listGrantAgentRequests(database.app, user.id, grant.id);
    expect(listed[0]).toMatchObject({
      id: created.id,
      status: 'pending',
      allowancePaid: true,
      allowanceClaimed: true,
      secondsLeft: null,
    });
    const noted = await database.app<{ data: { requestId: string; signature: string } }[]>`
      select data from voxsol.audit_log where user_id = ${user.id} and kind = 'allowance_paid'
    `;
    expect(noted).toHaveLength(1);
    expect(noted[0]?.data).toMatchObject({
      requestId: created.id,
      requestKind: 'swap',
      signature: sig,
    });
    const again = await raised(
      () => database.app`
        update voxsol.agent_requests
        set allowance_paid_at = voxsol.clock() + interval '1 second'
        where id = ${created.id}
      `,
    );
    expect(again.code).toBe('VX001');
    expect(again.message).toContain('allowance paid mark cannot change that way');
    const cleared = await raised(
      () => database.app`
        update voxsol.agent_requests
        set allowance_paid_at = null
        where id = ${created.id}
      `,
    );
    expect(cleared.code).toBe('VX001');
    expect(cleared.message).toContain('allowance paid mark cannot change that way');
    expect(await markAllowancePaid(database.app, user.id, signature('missing'))).toBe('gone');
  });
});
