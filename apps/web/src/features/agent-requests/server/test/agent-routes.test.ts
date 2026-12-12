import {
  createAgentRequest,
  getAddressBook,
  getProposal,
  pauseAgentRequests,
  transaction,
} from '@voxsol/db';
import { proposeGrant } from '@voxsol/db/testing';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { saveProposalIn } from '@/features/send/server/db-save';
import type { ProposalDraft } from '@/features/send/server/deps';
import { userWithMom } from '@/features/voice/server/test/fixtures';
import { auditWriterFor } from '@/server/audit-trail';
import {
  ENV,
  get,
  newPrivyUserId,
  read,
  routeDeps,
  SITE,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import {
  agentInboxRoute,
  declineRequestRoute,
  pauseRequestsRoute,
  resumeRequestsRoute,
} from '../routes';

const HASH = 'ab'.repeat(32);

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

function emptyPost(path: string, token: string, origin: string | null = SITE): Request {
  const headers = new Headers({ authorization: `Bearer ${token}` });
  if (origin !== null) headers.set('origin', origin);
  return new Request(SITE + path, { method: 'POST', headers });
}

function draftFor(contactId: string, amount: string, requestId?: string): ProposalDraft {
  const intent = {
    type: 'send' as const,
    contact: 'Mom',
    token: 'USDC' as const,
    amount: { value: amount, unit: 'token' as const },
  };
  return {
    requestId,
    finalizedHeight: null,
    proposal: {
      source: 'app',
      intent,
      language: 'en',
      previewText: 'You send USDC to Mom.',
      previewSpeech: 'You send USDC to Mom.',
      bounds: {
        kind: 'send',
        inputMint: TOKENS.USDC.mint,
        inputAmount: '1500000',
        contactId,
        maxFeeLamports: '10000',
      },
      unsignedTransaction: 'AQID',
      rebuild: { v: 1 },
    },
    intent: { source: 'app', intent },
    simulation: { changes: [], feeLamports: '5000', messageHash: HASH },
    issued: {
      messageHash: HASH,
      lastValidBlockHeight: 1000n,
      networkFee: 5000n,
      accountDeposit: 0n,
    },
  };
}

async function save(userId: string, draft: ProposalDraft) {
  const audit = auditWriterFor(userId, vi.fn());
  return transaction(database.app, (tx) =>
    saveProposalIn(tx, audit, userId, draft, (id) => ({ proposalId: id }) as never),
  );
}

describe('GET /api/agent', () => {
  it('answers 401 without a token, and canAsk is false while the switch is off', async () => {
    const { deps } = routeDeps(privy, database.app);
    const inbox = agentInboxRoute({ claudeOn: false, appPaused: false });
    expect((await inbox(get('/api/agent'), deps)).status).toBe(401);
    const { privyUserId } = await userWithMom(database.app);
    const token = await privy.tokenFor(privyUserId);
    expect(await read(await inbox(get('/api/agent', token), deps))).toMatchObject([
      200,
      { paused: null, canAsk: false, requests: [] },
      'no-store',
    ]);
  });

  it('reports the app pause over a user pause, and canAsk ignores both', async () => {
    const { privyUserId, user } = await userWithMom(database.app);
    await proposeGrant(database.app, user.id);
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const paused = agentInboxRoute({ claudeOn: true, appPaused: true });
    const [status, body] = await read(await paused(get('/api/agent', token), deps));
    expect(status).toBe(200);
    expect(body).toMatchObject({ paused: 'app', canAsk: true });
  });

  it('returns the saved contact for the app, and a decline needs the user', async () => {
    const { privyUserId, user } = await userWithMom(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const book = await getAddressBook(database.app, user.id);
    const contact = book.contacts[0];
    if (contact === undefined) throw new Error('contact');
    const asked = await createAgentRequest(database.app, user.id, {
      kind: 'send',
      token: 'USDC',
      amount: '200',
      unit: 'inr',
      contactId: contact.id,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const inbox = agentInboxRoute({ claudeOn: false, appPaused: false });
    const [status, body] = await read(await inbox(get('/api/agent', token), deps));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      canAsk: false,
      requests: [{ id: asked.id, contactName: 'Mom', contactAddress: contact.address }],
    });
    const decline = declineRequestRoute();
    const context = { params: Promise.resolve({ id: asked.id }) };
    expect(
      await read(
        await decline(emptyPost(`/api/agent/requests/${asked.id}/decline`, token), deps, context),
      ),
    ).toEqual([200, { declined: true }, 'no-store']);
    const gone = await read(
      await decline(emptyPost(`/api/agent/requests/${asked.id}/decline`, token), deps, context),
    );
    expect(gone[0]).toBe(409);
    expect(gone[1]).toEqual({ error: 'request_gone' });
  });

  it('pauses and resumes only from the app origin, and a second resume changes nothing', async () => {
    const { privyUserId, user } = await userWithMom(database.app);
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app, { env: { ...ENV, AI_PAUSED: '0' } });
    const pause = pauseRequestsRoute();
    const resume = resumeRequestsRoute();
    expect((await pause(emptyPost('/api/agent/pause', token, null), deps)).status).toBe(403);
    const paused = await read(await pause(emptyPost('/api/agent/pause', token), deps));
    expect(paused[0]).toBe(200);
    expect(paused[1]).toEqual({ paused: true });
    const inbox = agentInboxRoute({ claudeOn: false, appPaused: false });
    const waiting = await read(await inbox(get('/api/agent', token), deps));
    expect(waiting[0]).toBe(200);
    expect(waiting[1]).toMatchObject({ paused: 'user' });
    const lifted = await read(await resume(emptyPost('/api/agent/resume', token), deps));
    expect(lifted[1]).toEqual({ paused: false });
    const again = await read(await resume(emptyPost('/api/agent/resume', token), deps));
    expect(again[1]).toEqual({ paused: false });
    const running = await read(await inbox(get('/api/agent', token), deps));
    expect(running[0]).toBe(200);
    expect(running[1]).toMatchObject({ paused: null });
    const rows = await database.app<{ n: string }[]>`
      select count(*)::text as n from voxsol.agent_pauses where user_id = ${user.id}
    `;
    expect(rows[0]?.n).toBe('0');
  });

  it('lets somebody pause before they have signed the latest terms', async () => {
    const token = await privy.tokenFor(newPrivyUserId());
    const { deps } = routeDeps(privy, database.app);
    const inbox = agentInboxRoute({ claudeOn: true, appPaused: false });
    expect((await inbox(get('/api/agent', token), deps)).status).toBe(403);
    const paused = await pauseRequestsRoute()(emptyPost('/api/agent/pause', token), deps);
    expect(paused.status).toBe(200);
    const resumed = await resumeRequestsRoute()(emptyPost('/api/agent/resume', token), deps);
    expect(resumed.status).toBe(403);
  });

  it('says whether the user or Claude paused, and the app switch wins', async () => {
    const { privyUserId, user } = await userWithMom(database.app);
    await pauseAgentRequests(database.app, user.id, 'client');
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const inbox = agentInboxRoute({ claudeOn: true, appPaused: false });
    const [status, body] = await read(await inbox(get('/api/agent', token), deps));
    expect(status).toBe(200);
    expect(body).toMatchObject({ paused: 'client' });
    const over = agentInboxRoute({ claudeOn: true, appPaused: true });
    const app = await read(await over(get('/api/agent', token), deps));
    expect(app[1]).toMatchObject({ paused: 'app' });
  });

  it('gives a waiting ask the seconds the database has left', async () => {
    const { privyUserId, user } = await userWithMom(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const book = await getAddressBook(database.app, user.id);
    const contact = book.contacts[0];
    if (contact === undefined) throw new Error('contact');
    const asked = await createAgentRequest(database.app, user.id, {
      kind: 'send',
      token: 'USDC',
      amount: '1',
      unit: 'token',
      contactId: contact.id,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const token = await privy.tokenFor(privyUserId);
    const { deps } = routeDeps(privy, database.app);
    const inbox = agentInboxRoute({ claudeOn: false, appPaused: false });
    const [, body] = await read(await inbox(get('/api/agent', token), deps));
    const requests = (body as { requests: { id: string; secondsLeft: number }[] }).requests;
    const row = requests.find((item) => item.id === asked.id);
    expect(row?.secondsLeft).toBeGreaterThan(540);
    expect(row?.secondsLeft).toBeLessThanOrEqual(600);
  });
});

describe('a request does not approve itself', () => {
  it('links one matching plan as mcp and refuses a different plan', async () => {
    const { user } = await userWithMom(database.app);
    const grant = await proposeGrant(database.app, user.id);
    const book = await getAddressBook(database.app, user.id);
    const contact = book.contacts[0];
    if (contact === undefined) throw new Error('contact');
    const asked = await createAgentRequest(database.app, user.id, {
      kind: 'send',
      token: 'USDC',
      amount: '1.5',
      unit: 'token',
      contactId: contact.id,
      grantId: grant.id,
      clientName: 'Claude',
    });
    const missed = await save(user.id, draftFor(contact.id, '2', asked.id));
    expect(missed).toMatchObject({ ok: false, reason: 'request_mismatch' });
    const none = await database.app<{ n: string }[]>`
      select count(*)::text as n from voxsol.proposals where user_id = ${user.id}
    `;
    expect(none[0]?.n).toBe('0');
    const linked = await save(user.id, draftFor(contact.id, '1.5', asked.id));
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    const proposal = await getProposal(database.app, user.id, linked.response.proposalId);
    expect(proposal?.source).toBe('mcp');
    const again = await save(user.id, draftFor(contact.id, '1.5', asked.id));
    expect(again).toMatchObject({ ok: false, reason: 'request_answered' });
  });

  it('keeps source app when the plan names no request', async () => {
    const { user } = await userWithMom(database.app);
    const book = await getAddressBook(database.app, user.id);
    const contact = book.contacts[0];
    if (contact === undefined) throw new Error('contact');
    const saved = await save(user.id, draftFor(contact.id, '1.5'));
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const proposal = await getProposal(database.app, user.id, saved.response.proposalId);
    expect(proposal?.source).toBe('app');
  });
});
