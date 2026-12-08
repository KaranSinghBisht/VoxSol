import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendAudit, verifyAuditChain } from '../src/audit/audit-log.ts';
import { recordIssuedTransaction } from '../src/proposals/issued.ts';
import {
  actionInFlight,
  claimProposal,
  databaseClock,
  listSubmittedProposals,
  listSubmittedSends,
  lockProposal,
} from '../src/proposals/proposal-lock.ts';
import { cancelProposal, markProposalFinalized } from '../src/proposals/proposal-status.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { getSwapSearch, saveSwapSearch } from '../src/proposals/swap-search.ts';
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

const ISSUED = {
  messageHash: 'ab'.repeat(32),
  lastValidBlockHeight: '1000150',
  networkFee: '5000',
  accountDeposit: '0',
};
const CLAIMED = { messageHash: ISSUED.messageHash, lastValidBlockHeight: '1000150' };

/** A pending send with one transaction issued. */
async function pendingSend(): Promise<{ userId: string; id: string }> {
  const user = await newUser(database.app);
  const mom = await newContact(database.app, user, 'Mom');
  const { id } = await createProposal(database.app, user.id, sendProposal(mom));
  await recordIssuedTransaction(database.app, user.id, id, ISSUED);
  return { userId: user.id, id };
}

/** A pending swap for `userId`, with one transaction issued from a Jupiter order. */
async function pendingSwap(userId: string): Promise<string> {
  const { id } = await createProposal(database.app, userId, swapProposal());
  await recordIssuedTransaction(database.app, userId, id, {
    ...ISSUED,
    orderRequestId: 'req-1',
    minOutputAmount: '60000000',
  });
  return id;
}

function claim(userId: string, id: string, label: string) {
  return database.app.begin((tx) => claimProposal(tx, userId, id, signature(label), CLAIMED));
}

describe('claimProposal', () => {
  it('approves a pending send and claims it once; a later claim is already_claimed', async () => {
    const { userId, id } = await pendingSend();
    const first = await claim(userId, id, 'first');
    expect(first.outcome).toBe('claimed');
    expect(first.proposal.status).toBe('submitted');
    expect(first.proposal.claimedTransaction).toEqual(CLAIMED);
    const second = await claim(userId, id, 'second');
    expect(second.outcome).toBe('already_claimed');
    expect(second.proposal.transactionSignature).toBe(signature('first'));
  });

  it('refuses a send past its 10 minutes, by the database’s clock, and claims nothing', async () => {
    const { userId, id } = await pendingSend();
    await ageProposal(database, id, 11);
    await expectDbError(claim(userId, id, 'late'), 'proposal_expired');
    const after = await database.app.begin((tx) => lockProposal(tx, userId, id));
    expect(after?.status).toBe('pending');
  });

  it('refuses while another of the user’s actions is submitted, a swap or a send', async () => {
    const { userId, id } = await pendingSend();
    const swap = await pendingSwap(userId);
    expect((await claim(userId, swap, 'swap first')).outcome).toBe('claimed');
    await expectDbError(claim(userId, id, 'send second'), 'action_in_flight');
    const after = await database.app.begin((tx) => lockProposal(tx, userId, id));
    expect(after?.status).toBe('pending');
    await markProposalFinalized(database.app, userId, swap);
    expect((await claim(userId, id, 'send now')).outcome).toBe('claimed');
    // A claim of the proposal already in flight still reports it, never refuses.
    expect((await claim(userId, id, 'send again')).outcome).toBe('already_claimed');
  });

  it('refuses a cancelled send, and another user’s', async () => {
    const { userId, id } = await pendingSend();
    const stranger = await newUser(database.app);
    await expectDbError(claim(stranger.id, id, 'theirs'), 'proposal_not_found');
    await cancelProposal(database.app, userId, id);
    await expectDbError(claim(userId, id, 'cancelled'), 'invalid_transition');
  });
});

describe('actionInFlight', () => {
  it('says whether a send or swap of the user’s is submitted and not yet final or failed', async () => {
    const { userId, id } = await pendingSend();
    const inFlight = () => database.app.begin((tx) => actionInFlight(tx, userId));
    expect(await inFlight()).toBe(false);
    await claim(userId, id, 'in flight');
    expect(await inFlight()).toBe(true);
    await markProposalFinalized(database.app, userId, id);
    expect(await inFlight()).toBe(false);
    const swap = await pendingSwap(userId);
    await claim(userId, swap, 'swap in flight');
    expect(await inFlight()).toBe(true);
  });

  it('stops counting one whose claimed transaction can no longer land, by the finalized height, once two minutes old', async () => {
    const { userId, id } = await pendingSend();
    await claim(userId, id, 'lapsing');
    const at = (height: string | null) =>
      database.app.begin((tx) => actionInFlight(tx, userId, height));
    // Claimed moments ago: no height frees it, however high an RPC reports.
    expect(await at('999999999')).toBe(true);
    await ageProposal(database, id, 1.9);
    expect(await at('1000151')).toBe(true);
    await ageProposal(database, id, 0.2);
    // Claimed with a last valid height of 1,000,150: it can land while the finalized height is at most that.
    expect([await at(null), await at('1000000'), await at('1000150')]).toEqual([true, true, true]);
    expect(await at('1000151')).toBe(false);
    const swap = await pendingSwap(userId);
    const claimed = database.app.begin((tx) =>
      claimProposal(tx, userId, swap, signature('next'), CLAIMED, '1000151'),
    );
    expect((await claimed).outcome).toBe('claimed');
  });
});

describe('the swap search cursor', () => {
  it('starts empty, then records its upper slot once and moves only forward', async () => {
    const user = await newUser(database.app);
    const swap = await pendingSwap(user.id);
    const [first, second] = [signature('cursor 1'), signature('cursor 2')];
    expect(await getSwapSearch(database.app, user.id, swap)).toBeNull();
    const save = (place: { upperSlot: string; examined: number; before: string | null }) =>
      saveSwapSearch(database.app, user.id, swap, place);
    await save({ upperSlot: '400', examined: 0, before: null });
    await save({ upperSlot: '400', examined: 20, before: first });
    await save({ upperSlot: '400', examined: 40, before: second });
    const kept = { upperSlot: '400', examined: 40, before: second };
    expect(await getSwapSearch(database.app, user.id, swap)).toEqual(kept);
    await expectDbError(save({ upperSlot: '400', examined: 10, before: second }), 'immutable');
    await expectDbError(save({ upperSlot: '401', examined: 40, before: second }), 'immutable');
    await expectDbError(save({ upperSlot: '400', examined: 40, before: null }), 'immutable');
    await expectDbError(save({ upperSlot: '400', examined: 40, before: 'x' }), 'invalid_input');
    const stranger = await newUser(database.app);
    const theirs = { upperSlot: '9', examined: 99, before: null };
    await saveSwapSearch(database.app, stranger.id, swap, theirs).catch(() => undefined);
    expect(await getSwapSearch(database.app, user.id, swap)).toEqual(kept);
  });
});

describe('lockProposal', () => {
  it('reads the user’s own proposal only', async () => {
    const { userId, id } = await pendingSend();
    const stranger = await newUser(database.app);
    const mine = await database.app.begin((tx) => lockProposal(tx, userId, id));
    expect(mine?.id).toBe(id);
    expect(await database.app.begin((tx) => lockProposal(tx, stranger.id, id))).toBeNull();
  });
});

describe('listSubmittedSends', () => {
  it('lists every user’s submitted sends, longest waiting first, and nothing else', async () => {
    const a = await pendingSend();
    const b = await pendingSend();
    const pending = await pendingSend();
    const final = await pendingSend();
    const swapper = await newUser(database.app);
    await createProposal(database.app, swapper.id, swapProposal());
    await claim(a.userId, a.id, 'a');
    await claim(b.userId, b.id, 'b');
    await claim(final.userId, final.id, 'final');
    await markProposalFinalized(database.app, final.userId, final.id);
    const listed = await listSubmittedSends(database.app, 100);
    const ids = listed.map((each) => each.proposal.id);
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    expect(ids).not.toContain(pending.id);
    expect(ids).not.toContain(final.id);
    expect(listed.find((each) => each.proposal.id === b.id)?.userId).toBe(b.userId);
    expect(listed.every((each) => each.proposal.status === 'submitted')).toBe(true);
    expect(await listSubmittedSends(database.app, 1)).toHaveLength(1);
  });

  it('lists submitted swaps apart from sends', async () => {
    const send = await pendingSend();
    const swapper = await newUser(database.app);
    const swap = await pendingSwap(swapper.id);
    await claim(send.userId, send.id, 'listed send');
    await claim(swapper.id, swap, 'listed swap');
    const swaps = (await listSubmittedProposals(database.app, 'swap', 100)).map(
      (e) => e.proposal.id,
    );
    expect(swaps).toContain(swap);
    expect(swaps).not.toContain(send.id);
    await expectDbError(
      listSubmittedProposals(database.app, 'receive' as 'swap', 1),
      'invalid_input',
    );
  });

  it('takes a limit of 1 to 100 only', async () => {
    await expectDbError(listSubmittedSends(database.app, 0), 'invalid_input');
    await expectDbError(listSubmittedSends(database.app, 101), 'invalid_input');
  });
});

describe('databaseClock', () => {
  it('reads voxsol.clock()', async () => {
    const before = await dbNow(database);
    const now = await databaseClock(database.app);
    expectBetween(now, before, await dbNow(database));
  });
});

describe('a send’s simulation entry', () => {
  it('names the issued transaction it simulated, and refuses a hash of any other shape', async () => {
    const { userId, id } = await pendingSend();
    const data = { changes: [], feeLamports: '5000', messageHash: ISSUED.messageHash };
    await appendAudit(database.app, userId, { kind: 'simulation', proposalId: id, data });
    expect((await verifyAuditChain(database.app, userId)).ok).toBe(true);
    const bad = { ...data, messageHash: 'AB'.repeat(32) };
    await expectDbError(
      appendAudit(database.app, userId, { kind: 'simulation', proposalId: id, data: bad }),
      'invalid_input',
    );
  });
});
