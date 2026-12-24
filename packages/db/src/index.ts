// Server only: this package connects to the database with credentials from
// the environment. Next.js fails the build if a client component imports it.
import 'server-only';

export {
  createDb,
  parseDatabaseUrl,
  type Db,
  type DbOptions,
  type Queryable,
  type Tx,
} from './client.ts';
export { SUPABASE_ROOT_CA } from './tls/supabase-ca.ts';
export { DB_ERROR_CODES, DbError, type DbErrorCode } from './errors.ts';
export { inTransaction, transaction } from './transaction.ts';
export type { JsonObject, JsonValue } from './json.ts';

export {
  acceptPrivacyNotice,
  acceptTerms,
  confirmAdult,
  getUser,
  setUserPreferences,
  setUserWallet,
  upsertUser,
  type UserPreferences,
} from './users/users.ts';
export type { User } from './users/user-row.ts';
export { recordFirstUse, type FirstUseInput, type RecordedFirstUse } from './users/first-use.ts';
export { eraseUser } from './users/erase.ts';
export {
  eraseDueUsers,
  type ErasedBatch,
  keepAccount,
  readDeletionDue,
  readDeletionDueByPrivy,
  requestAccountDeletion,
} from './users/deletion.ts';

export {
  createInvite,
  hasRedeemedInvite,
  redeemInvite,
  type CreatedInvite,
  type NewInvite,
} from './invites/invites.ts';

export {
  applyContactChange,
  findContactByName,
  getAddressBook,
  getContact,
  listContactChanges,
  type AddressBook,
  type Contact,
  type ContactChange,
} from './contacts/contacts.ts';
export {
  verifiedContactChange,
  type ContactChangeFields,
  type VerifiedContactChange,
} from './contacts/contact-change.ts';
export { contactNameKey } from './contacts/contact-key.ts';

export {
  checkIdempotencyKey,
  pruneIdempotencyKeys,
  saveIdempotentAnswer,
  type IdempotencyCheck,
  type IdempotencyLookup,
  type IdempotentAnswer,
} from './idempotency/idempotency.ts';

export {
  createProposal,
  expireAllOverdueProposals,
  expireOverdueProposals,
  getProposal,
  listOpenProposals,
  listPendingProposals,
  OPEN_PROPOSALS_LISTED,
} from './proposals/proposals.ts';
export {
  approveProposal,
  cancelProposal,
  markProposalFailed,
  markProposalFinalized,
  markProposalSubmitted,
  type ClaimedInput,
  type SubmitClaim,
} from './proposals/proposal-status.ts';
export {
  actionInFlight,
  claimProposal,
  databaseClock,
  listSubmittedProposals,
  listSubmittedSends,
  lockProposal,
  type SubmittedProposal,
  type SubmittedSend,
} from './proposals/proposal-lock.ts';
export { getSwapSearch, saveSwapSearch, type SwapSearch } from './proposals/swap-search.ts';
export {
  ISSUED_PER_PROPOSAL_LIMIT,
  listIssuedTransactions,
  recordIssuedTransaction,
  type IssuedTransaction,
  type NewIssuedTransaction,
} from './proposals/issued.ts';
export { simulationQuoteHeights } from './audit/quote-height.ts';
export {
  PROPOSAL_LIFETIME_MS,
  PROPOSAL_SOURCES,
  PROPOSAL_STATUSES,
  type NewProposal,
  type ProposalIntent,
  type ProposalSource,
  type ProposalStatus,
} from './proposals/proposal-input.ts';
export type { ClaimedTransaction, Proposal, ProposalBounds } from './proposals/proposal-row.ts';

export {
  getLedgerEntry,
  listLedger,
  markLedgerFailed,
  markLedgerFinalized,
  recordLedgerEntry,
  type LedgerCursor,
} from './ledger/ledger.ts';
export {
  LEDGER_KINDS,
  LEDGER_STATUSES,
  type LedgerKind,
  type LedgerMovement,
  type LedgerStatus,
  type NewLedgerEntry,
} from './ledger/ledger-input.ts';
export type { LedgerEntry } from './ledger/ledger-row.ts';
export {
  ACTIVITY_LOOKUP_MAX,
  ledgerSignaturesAmong,
  sendRecipients,
  type SendRecipient,
} from './ledger/activity-reads.ts';

export {
  appendAudit,
  appendTranscript,
  verifyAuditChain,
  type AuditAppend,
} from './audit/audit-log.ts';
export { AUDIT_KINDS } from './audit/audit-entry.ts';
export type { AuditKind, NewAuditEntry, NewTranscript } from './audit/audit-entry.ts';
export { auditHash, auditMessage, GENESIS_HASH, type AuditLink } from './audit/audit-hash.ts';
export { canonicalJson } from './audit/canonical-json.ts';
export type { AuditBreak, AuditChainReport } from './audit/audit-verify.ts';

export { oauthStore } from './oauth/oauth-store.ts';
export { pruneOAuth, revokeAllOAuthGrants } from './oauth/oauth-apps.ts';
export {
  MAX_WAITING_REQUESTS,
  OAUTH_SCOPES,
  type AccessLookup,
  type CodeRecord,
  type ConnectionEvent,
  type Grant,
  type ListedGrant,
  type NewGrant,
  type OAuthScope,
  type OAuthStore,
  type PendingRequest,
  type RedeemedCode,
  type RevokedBy,
  type RotatedRefresh,
  type TokenRecord,
} from './oauth/oauth-types.ts';

export {
  readSpendStanding,
  reserveSpend,
  settleSpend,
  type SpendRequest,
  type SpendReservation,
  type SpendStanding,
} from './spend/spend.ts';
export {
  maxUnits,
  SPEND_KINDS,
  SPEND_RULES,
  spendCost,
  type SpendKind,
} from './spend/spend-rules.ts';

export {
  APP_LOG_RETENTION_DAYS,
  MAX_APP_LOG_BATCH,
  MAX_APP_LOG_BYTES,
  MAX_APP_LOG_FIELDS,
  pruneAppLogs,
  writeAppLog,
  writeAppLogs,
  type NewAppLog,
} from './app-logs/app-logs.ts';

export {
  readSanctionsList,
  writeSanctionsList,
  type SanctionsDownload,
  type SanctionsListRecord,
  type StoredSanctionsList,
} from './sanctions/sanctions-list.ts';
export {
  recordSanctionsList,
  sanctionsListStore,
  type RecordedSanctionsList,
  type SanctionsListWrite,
  type WarningsMemory,
} from './sanctions/record-list.ts';

export { createAgentRequest, type CreatedAgentRequest } from './agent-requests/create.ts';
export {
  beginAgentLink,
  cancelAgentRequest,
  declineAgentRequest,
  linkAgentRequest,
  type CancelResult,
} from './agent-requests/review.ts';
export {
  claimAllowanceSignature,
  listEveryUnpaidAllowanceClaim,
  listUnpaidAllowanceClaims,
  markAllowancePaid,
  releaseAllowanceClaim,
  type AllowanceClaim,
  type AllowancePaid,
  type AllowanceRelease,
  type ReleaseReason,
  type UnpaidClaim,
} from './agent-requests/claim.ts';
export { pauseAgentRequests, readAgentPause, resumeAgentRequests } from './agent-requests/pause.ts';
export {
  listGrantAgentRequests,
  listInboxRequests,
  readAgentInbox,
  readClaimedAsk,
  readWaitingAsk,
  userCanPropose,
  type AgentInbox,
  type ClaimedAsk,
  type WaitingAsk,
} from './agent-requests/reads.ts';
export { expireAllAgentRequests, pruneAgentRequests } from './agent-requests/maintain.ts';
export { listSendSwapActivity, type AgentActivity } from './agent-requests/activity.ts';
export {
  AGENT_KINDS,
  AGENT_STATUSES,
  type AgentRequestMatch,
  type NewAgentRequest,
} from './agent-requests/input.ts';
export type { GrantRequest, InboxRequest } from './agent-requests/rows.ts';
