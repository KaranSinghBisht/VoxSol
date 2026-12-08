import { tokenForMint } from '@voxsol/intents/tokens';
import type {
  CancelOutcome,
  ClaimOutcome,
  ClaimRecord,
  IssuedSwap,
  PlanAnswer,
  RequoteOutcome,
  SaveOutcome,
  StoredSwap,
  SwapDraft,
  SwapSearchPlace,
  SwapSettlement,
  SwapStore,
} from '../server/deps';
import type { SwapLedgerEntry } from '../server/records';
import { readSwapRebuild } from '../server/records';

export interface AuditRow {
  readonly kind: string;
  readonly proposalId: string;
  readonly data: unknown;
}

const TEN_MINUTES = 10 * 60 * 1000;
/** The database's MIN_LAPSED_CLAIM_AGE_S, in milliseconds. */
const LAPSED_CLAIM_AGE_MS = 120_000;

/**
 * The swap store in memory, with the database's rules the steps rely on
 * (packages/db): one action in flight per user (a send counts, through
 * `otherActionInFlight`), the claim given once and only for an issued
 * transaction, issues only while pending and inside the 10 minutes and at
 * most 20, settling only from submitted, the ledger written once.
 */
export class MemorySwapStore implements SwapStore {
  readonly proposals = new Map<string, StoredSwap & { userId: string }>();
  readonly issued = new Map<string, IssuedSwap[]>();
  readonly audit: AuditRow[] = [];
  readonly ledger: SwapLedgerEntry[] = [];
  readonly searches = new Map<string, SwapSearchPlace>();
  /** When each proposal was claimed, by this store's clock. */
  readonly claimedAt = new Map<string, number>();
  /** A send of the user's submitted and unsettled, which this store of swaps can't list. */
  otherActionInFlight = false;
  broken = false;
  private next = 1;

  constructor(private readonly now: () => number) {}

  private check(): void {
    if (this.broken) throw new Error('database down');
  }

  /** As the database does: a submitted action counts until the finalized chain is past its bound, two minutes after its claim. */
  private inFlight(userId: string, except: string | null, height: bigint | null = null): boolean {
    const lapsed = (each: StoredSwap) =>
      height !== null &&
      each.claimed !== null &&
      each.claimed.lastValidBlockHeight < height &&
      this.now() - (this.claimedAt.get(each.id) ?? this.now()) >= LAPSED_CLAIM_AGE_MS;
    return (
      this.otherActionInFlight ||
      [...this.proposals.values()].some(
        (each) =>
          each.userId === userId &&
          each.status === 'submitted' &&
          each.id !== except &&
          !lapsed(each),
      )
    );
  }

  private update(id: string, change: Partial<StoredSwap>): void {
    const found = this.proposals.get(id);
    if (found === undefined) throw new Error('proposal_not_found');
    this.proposals.set(id, { ...found, ...change });
  }

  saveProposal(userId: string, draft: SwapDraft, respond: PlanAnswer): Promise<SaveOutcome> {
    this.check();
    if (this.inFlight(userId, null, draft.finalizedHeight)) {
      return Promise.resolve({ ok: false, reason: 'action_in_flight' });
    }
    const id = `00000000-0000-4000-9000-${String(this.next++).padStart(12, '0')}`;
    const expiresAt = new Date(this.now() + TEN_MINUTES);
    const { bounds } = draft.proposal;
    const from = tokenForMint(bounds.inputMint);
    const to = tokenForMint(bounds.outputMint);
    const rebuild = readSwapRebuild(draft.proposal.rebuild);
    if (from === null || to === null || rebuild === null) throw new Error('invalid_input');
    this.proposals.set(id, {
      id,
      userId,
      status: 'pending',
      from,
      to,
      amount: BigInt(bounds.inputAmount),
      minOutput: BigInt(bounds.minOutputAmount),
      maxFeeLamports: BigInt(bounds.maxFeeLamports),
      rebuild,
      signature: null,
      failureCode: null,
      claimed: null,
      createdAt: new Date(this.now()),
      expiresAt,
    });
    this.audit.push({ kind: 'intent', proposalId: id, data: draft.intent });
    this.audit.push({ kind: 'simulation', proposalId: id, data: draft.simulation });
    this.issued.set(id, [draft.issued]);
    return Promise.resolve({ ok: true, response: respond(id, expiresAt) });
  }

  findProposal(userId: string, proposalId: string): Promise<StoredSwap | null> {
    this.check();
    const found = this.proposals.get(proposalId);
    return Promise.resolve(found?.userId === userId ? found : null);
  }

  openSwaps(userId: string): Promise<readonly StoredSwap[]> {
    this.check();
    const open = [...this.proposals.values()].filter(
      (each) =>
        each.userId === userId &&
        (each.status === 'approved' ||
          each.status === 'submitted' ||
          (each.status === 'pending' && each.expiresAt.getTime() > this.now())),
    );
    return Promise.resolve(open.reverse());
  }

  actionInFlight(userId: string, height: bigint | null): Promise<boolean> {
    this.check();
    return Promise.resolve(this.inFlight(userId, null, height));
  }

  searchOf(_userId: string, proposalId: string): Promise<SwapSearchPlace | null> {
    return Promise.resolve(this.searches.get(proposalId) ?? null);
  }

  saveSearch(_userId: string, proposalId: string, place: SwapSearchPlace): Promise<void> {
    const before = this.searches.get(proposalId);
    if (
      before !== undefined &&
      (before.upperSlot !== place.upperSlot ||
        before.examined > place.examined ||
        (before.before !== null && place.before === null))
    ) {
      throw new Error('immutable');
    }
    this.searches.set(proposalId, place);
    return Promise.resolve();
  }

  issuedTransactions(_userId: string, proposalId: string): Promise<readonly IssuedSwap[]> {
    this.check();
    return Promise.resolve(this.issued.get(proposalId) ?? []);
  }

  recordRequote(
    _userId: string,
    proposalId: string,
    issued: IssuedSwap,
    simulation: unknown,
  ): Promise<RequoteOutcome> {
    this.check();
    const found = this.proposals.get(proposalId);
    if (found?.status !== 'pending') return Promise.resolve('not_pending');
    if (found.expiresAt.getTime() <= this.now()) return Promise.resolve('expired');
    const list = this.issued.get(proposalId) ?? [];
    if (list.length >= 20 || list.some((each) => each.messageHash === issued.messageHash)) {
      return Promise.resolve('reissue_limit');
    }
    this.issued.set(proposalId, [...list, issued]);
    this.audit.push({ kind: 'simulation', proposalId, data: simulation });
    return Promise.resolve('recorded');
  }

  claim(userId: string, proposalId: string, record: ClaimRecord): Promise<ClaimOutcome> {
    this.check();
    const found = this.proposals.get(proposalId);
    if (found?.userId !== userId) throw new Error('proposal_not_found');
    if (found.status === 'submitted' || found.status === 'finalized') {
      return Promise.resolve({ outcome: 'already_claimed', proposal: found });
    }
    if (this.inFlight(userId, proposalId, record.finalizedHeight)) {
      return Promise.resolve({ outcome: 'in_flight' });
    }
    if (found.status !== 'pending' && found.status !== 'approved') {
      return Promise.resolve({ outcome: 'not_claimable' });
    }
    if (found.expiresAt.getTime() <= this.now()) return Promise.resolve({ outcome: 'expired' });
    const known = (this.issued.get(proposalId) ?? []).some(
      (each) =>
        each.messageHash === record.claimed.messageHash &&
        each.lastValidBlockHeight === record.claimed.lastValidBlockHeight,
    );
    if (!known) throw new Error('invalid_input');
    this.update(proposalId, {
      status: 'submitted',
      signature: record.signature,
      claimed: record.claimed,
    });
    this.claimedAt.set(proposalId, this.now());
    this.audit.push({ kind: 'approval', proposalId, data: record.approval });
    this.audit.push({ kind: 'signature', proposalId, data: { signature: record.signature } });
    return Promise.resolve({ outcome: 'claimed' });
  }

  settle(_userId: string, proposalId: string, settlement: SwapSettlement): Promise<void> {
    this.check();
    const found = this.proposals.get(proposalId);
    if (found?.status !== 'submitted') return Promise.resolve();
    this.ledger.push(settlement.ledger);
    const code = settlement.status === 'failed' ? settlement.code : null;
    this.update(proposalId, { status: settlement.status, failureCode: code });
    const slot = settlement.slot === null ? null : settlement.slot.toString();
    this.audit.push({
      kind: 'outcome',
      proposalId,
      data: { status: settlement.status, slot, code },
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
    this.audit.push({
      kind: 'outcome',
      proposalId,
      data: { status: 'cancelled', slot: null, code: null },
    });
    return Promise.resolve({ outcome: 'cancelled' });
  }
}
