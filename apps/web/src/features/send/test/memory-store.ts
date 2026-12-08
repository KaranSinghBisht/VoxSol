import type { Address } from '@solana/kit';
import { tokenForMint } from '@voxsol/intents/tokens';
import type {
  CancelOutcome,
  ClaimOutcome,
  IssuedTransaction,
  PlanAnswer,
  ProposalDraft,
  ReissueOutcome,
  SaveOutcome,
  SendStore,
  ServerBook,
  StoredSend,
  SubmissionRecord,
} from '../server/deps';
import { readRebuild } from '../server/records';

export interface AuditRow {
  readonly kind: string;
  readonly proposalId: string;
  readonly data: unknown;
}

export interface LedgerRow {
  readonly signature: string;
  status: 'submitted' | 'finalized' | 'failed';
  slot: bigint | null;
  readonly entry: SubmissionRecord['ledger'];
}

const TEN_MINUTES = 10 * 60 * 1000;

/**
 * @voxsol/db's rules for sends, in memory: user-scoped rows, at most 3
 * pending, approval only inside 10 minutes, and the submit claim that
 * exactly one caller wins. Every method that writes is synchronous inside,
 * so two callers interleaving at their awaits behave like two requests
 * serialized by the row lock.
 */
export class MemoryStore implements SendStore {
  book: ServerBook;
  readonly proposals = new Map<string, StoredSend & { userId: string }>();
  readonly drafts: ProposalDraft[] = [];
  readonly issued = new Map<string, IssuedTransaction[]>();
  readonly audit: AuditRow[] = [];
  readonly ledger: LedgerRow[] = [];
  /** Throw from every method, as a database outage would. */
  broken = false;
  /** Answer saveProposal with this refusal instead. */
  refuseSave: Extract<SaveOutcome, { ok: false }>['reason'] | null = null;
  private next = 1;

  constructor(
    book: ServerBook,
    private readonly now: () => number,
  ) {
    this.book = book;
  }

  /** A swap of the user's submitted and unsettled, which this store of sends can't list. */
  otherActionInFlight = false;
  /** Lets several sends be submitted at once, as rows from before the in-flight rule can be. */
  ignoreInFlight = false;

  private check(): void {
    if (this.broken) throw new Error('database down');
  }

  addressBook(): Promise<ServerBook> {
    this.check();
    return Promise.resolve(this.book);
  }

  saveProposal(userId: string, draft: ProposalDraft, respond: PlanAnswer): Promise<SaveOutcome> {
    this.check();
    if (this.refuseSave !== null) return Promise.resolve({ ok: false, reason: this.refuseSave });
    const submitted = [...this.proposals.values()].some(
      (each) => each.userId === userId && each.status === 'submitted',
    );
    if (submitted) return Promise.resolve({ ok: false, reason: 'send_in_flight' });
    const contact = this.book.contacts.find((each) => each.id === draft.proposal.bounds.contactId);
    if (contact === undefined) return Promise.resolve({ ok: false, reason: 'contact_gone' });
    const id = `00000000-0000-4000-8000-${String(this.next++).padStart(12, '0')}`;
    const expiresAt = new Date(this.now() + TEN_MINUTES);
    this.proposals.set(id, this.stored(id, userId, draft, contact.address, expiresAt));
    this.drafts.push(draft);
    this.issued.set(id, [draft.issued]);
    this.audit.push({ kind: 'intent', proposalId: id, data: draft.intent });
    this.audit.push({ kind: 'simulation', proposalId: id, data: draft.simulation });
    return Promise.resolve({ ok: true, response: respond(id, expiresAt) });
  }

  private stored(
    id: string,
    userId: string,
    draft: ProposalDraft,
    recipient: Address,
    expiresAt: Date,
  ): StoredSend & { userId: string } {
    const { bounds, rebuild } = draft.proposal;
    const token = tokenForMint(bounds.inputMint);
    const read = readRebuild(rebuild);
    if (token === null || read === null) throw new Error('bad draft');
    return {
      id,
      userId,
      status: 'pending',
      token,
      amount: BigInt(bounds.inputAmount),
      contactId: bounds.contactId,
      recipient,
      maxFeeLamports: BigInt(bounds.maxFeeLamports),
      rebuild: read,
      transactionSignature: null,
      failureCode: null,
      claimed: null,
      expiresAt,
    };
  }

  findProposal(userId: string, proposalId: string): Promise<StoredSend | null> {
    this.check();
    const found = this.proposals.get(proposalId);
    return Promise.resolve(found?.userId === userId ? found : null);
  }

  /** listOpenProposals: pending and inside its time, approved, or submitted; newest first. */
  openSends(userId: string): Promise<readonly StoredSend[]> {
    this.check();
    const now = this.now();
    const open = [...this.proposals.values()].filter(
      (each) =>
        each.userId === userId &&
        (each.status === 'approved' ||
          each.status === 'submitted' ||
          (each.status === 'pending' && each.expiresAt.getTime() > now)),
    );
    return Promise.resolve(open.reverse());
  }

  issuedTransactions(_userId: string, proposalId: string): Promise<readonly IssuedTransaction[]> {
    this.check();
    return Promise.resolve(this.issued.get(proposalId) ?? []);
  }

  /** As the database does: only while pending and inside its time, at most 20, each hash once. */
  recordReissue(
    _userId: string,
    proposalId: string,
    issued: IssuedTransaction,
    simulation: unknown,
  ): Promise<ReissueOutcome> {
    this.check();
    const found = this.proposals.get(proposalId);
    const list = this.issued.get(proposalId) ?? [];
    if (found?.status === 'expired') return Promise.resolve('expired');
    if (found?.status !== 'pending') return Promise.resolve('not_pending');
    if (found.expiresAt.getTime() <= this.now()) return Promise.resolve('expired');
    if (list.length >= 20 || list.some((each) => each.messageHash === issued.messageHash)) {
      return Promise.resolve('reissue_limit');
    }
    list.push(issued);
    this.audit.push({ kind: 'simulation', proposalId, data: simulation });
    return Promise.resolve('recorded');
  }

  private update(proposalId: string, change: Partial<StoredSend>): void {
    const found = this.proposals.get(proposalId);
    if (found === undefined) throw new Error('proposal_not_found');
    this.proposals.set(proposalId, { ...found, ...change });
  }

  claim(userId: string, proposalId: string, record: SubmissionRecord): Promise<ClaimOutcome> {
    this.check();
    const found = this.proposals.get(proposalId);
    if (found?.userId !== userId) throw new Error('proposal_not_found');
    // As the database does: one action in flight per user, across sends and swaps.
    const another = [...this.proposals.entries()].some(
      ([id, each]) => id !== proposalId && each.userId === userId && each.status === 'submitted',
    );
    const blocked = (another && !this.ignoreInFlight) || this.otherActionInFlight;
    if (blocked) return Promise.resolve({ outcome: 'in_flight' });
    if (found.status === 'pending') {
      if (found.expiresAt.getTime() <= this.now()) return Promise.resolve({ outcome: 'expired' });
      this.update(proposalId, { status: 'approved' });
    }
    const current = this.proposals.get(proposalId) ?? found;
    if (current.status === 'approved') {
      const issued = this.issued.get(proposalId) ?? [];
      const known = issued.some(
        (each) =>
          each.messageHash === record.claimed.messageHash &&
          each.lastValidBlockHeight === record.claimed.lastValidBlockHeight,
      );
      // As the database does: a claim names one of this proposal's own issued transactions.
      if (!known) throw new Error('invalid_input');
      this.update(proposalId, {
        status: 'submitted',
        transactionSignature: record.signature,
        claimed: record.claimed,
      });
      this.audit.push({ kind: 'approval', proposalId, data: record.approval });
      this.audit.push({ kind: 'signature', proposalId, data: { signature: record.signature } });
      this.ledger.push({
        signature: record.signature,
        status: 'submitted',
        slot: null,
        entry: record.ledger,
      });
      return Promise.resolve({ outcome: 'claimed' });
    }
    const claimed =
      current.status === 'submitted' ||
      current.status === 'finalized' ||
      (current.status === 'failed' && current.transactionSignature !== null);
    return Promise.resolve(
      claimed ? { outcome: 'already_claimed', proposal: current } : { outcome: 'not_claimable' },
    );
  }

  finalize(_userId: string, proposalId: string, signature: string, slot: bigint): Promise<void> {
    this.check();
    this.update(proposalId, { status: 'finalized' });
    const row = this.ledger.find((each) => each.signature === signature);
    if (row) Object.assign(row, { status: 'finalized', slot });
    this.audit.push({ kind: 'outcome', proposalId, data: { status: 'finalized', slot } });
    return Promise.resolve();
  }

  fail(
    _userId: string,
    proposalId: string,
    failure: { readonly code: string; readonly signature: string; readonly slot: bigint | null },
  ): Promise<void> {
    this.check();
    this.update(proposalId, { status: 'failed', failureCode: failure.code });
    const row = this.ledger.find((each) => each.signature === failure.signature);
    if (row) Object.assign(row, { status: 'failed', slot: failure.slot });
    this.audit.push({
      kind: 'outcome',
      proposalId,
      data: { status: 'failed', code: failure.code },
    });
    return Promise.resolve();
  }

  cancel(_userId: string, proposalId: string): Promise<CancelOutcome> {
    this.check();
    const found = this.proposals.get(proposalId);
    if (found === undefined) throw new Error('proposal_not_found');
    if (found.status !== 'pending')
      return Promise.resolve({ outcome: 'not_pending', status: found.status });
    this.update(proposalId, { status: 'cancelled' });
    this.audit.push({ kind: 'outcome', proposalId, data: { status: 'cancelled' } });
    return Promise.resolve({ outcome: 'cancelled' });
  }
}
