import {
  SYSTEM_PROGRAM,
  systemTransferData,
  TOKEN_ACCOUNT_RENT,
  TOKEN_PROGRAM,
  tokenTransferData,
  transferCheckedData,
  v1Config,
  type AnswerParts,
} from './history-answers';

/**
 * Transfers in the layouts observed on mainnet on 8 Dec 2026 (public RPC,
 * blocks 479,039,000 to 479,041,100), at version 1 unless a test asks for
 * another. Every address, signature and amount is the test's own.
 */

const BASE_FEE = 5_000n;

export interface SolTransfer {
  readonly version?: string;
  readonly signature: string;
  /** Signs and pays the fee. */
  readonly from: string;
  readonly to: string;
  readonly lamports: bigint;
  /** A v1 priority fee, in lamports in all (its `transactionConfig`). */
  readonly priorityFee?: bigint;
}

/**
 * A System transfer, as the plain SOL transfers among the v1 transactions
 * observed were: three keys (payer, recipient, System), header 1/0/1, and
 * by default no priority fee, so a fee of 5,000.
 */
export function solTransfer(transfer: SolTransfer): AnswerParts {
  const fromBefore = 15_362_671_646n;
  const toBefore = 1_136_295n;
  const fee = BASE_FEE + (transfer.priorityFee ?? 0n);
  return {
    version: transfer.version ?? '1',
    signatures: [transfer.signature],
    keys: [transfer.from, transfer.to, SYSTEM_PROGRAM],
    header: [1, 0, 1],
    instructions: [{ program: 2, accounts: [0, 1], data: systemTransferData(transfer.lamports) }],
    lamports: [
      [fromBefore, fromBefore - transfer.lamports - fee],
      [toBefore, toBefore + transfer.lamports],
      [1n, 1n],
    ],
    fee,
    ...(transfer.priorityFee === undefined ? {} : { config: v1Config(transfer.priorityFee) }),
  };
}

export interface TokenAccount {
  readonly account: string;
  readonly owner: string;
  /** Its balance before, in base units. */
  readonly before: bigint;
}

export interface TokenTransfer {
  readonly version?: string;
  readonly signature: string;
  /** Signs and pays: the source's owner, or a delegate the owner approved. */
  readonly authority: string;
  readonly source: TokenAccount;
  readonly destination: TokenAccount;
  readonly mint: string;
  readonly decimals: number;
  readonly amount: bigint;
}

/**
 * A wallet's transferChecked (authority, source, destination, mint, Token
 * program; header 1/0/2), in the message and balance shapes observed for
 * v1 token transfers.
 */
export function tokenTransfer(transfer: TokenTransfer): AnswerParts {
  const { source, destination, mint, decimals, amount } = transfer;
  const payer = 1_000_000_000n;
  const entry = (index: number, side: TokenAccount, held: bigint) => ({
    index,
    mint,
    owner: side.owner,
    amount: held,
    decimals,
  });
  return {
    version: transfer.version ?? '1',
    signatures: [transfer.signature],
    keys: [transfer.authority, source.account, destination.account, mint, TOKEN_PROGRAM],
    header: [1, 0, 2],
    instructions: [
      { program: 4, accounts: [1, 3, 2, 0], data: transferCheckedData(amount, decimals) },
    ],
    lamports: [
      [payer, payer - BASE_FEE],
      [TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT],
      [TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT],
      [388_469_166n, 388_469_166n],
      [251_230_698n, 251_230_698n],
    ],
    preTokens: [entry(1, source, source.before), entry(2, destination, destination.before)],
    postTokens: [
      entry(1, source, source.before - amount),
      entry(2, destination, destination.before + amount),
    ],
    fee: BASE_FEE,
  };
}

export interface Sweep {
  readonly signature: string;
  /** Signs and pays; its token account is emptied and closed. */
  readonly from: TokenAccount;
  readonly to: TokenAccount;
  /** The program the one top-level instruction calls. */
  readonly program: string;
  readonly mint: string;
}

/**
 * The one plain USDC movement found among the v1 transactions observed: a
 * program sweeps a token account into another owner's, closes it, and
 * sends the payer's lamports along (7 keys, header 1/0/3, the token and
 * System transfers as inner instructions, a priority fee of 5,310). The
 * amounts are the observed ones.
 */
export function sweep(transfer: Sweep): AnswerParts {
  const { from, to, mint } = transfer;
  const priorityFee = 5_310n;
  const fee = BASE_FEE + priorityFee;
  const closedRent = 1_488_440n;
  const payerBefore = 1_010_310n;
  const sent = payerBefore - fee + closedRent;
  const toBefore = 140_276_454_423n;
  const inner = `[{"index":0,"instructions":[{"accounts":[2,3,0],"data":"${tokenTransferData(from.before)}","programIdIndex":6,"stackHeight":2},{"accounts":[2,0,0],"data":"A","programIdIndex":6,"stackHeight":2},{"accounts":[0,1],"data":"${systemTransferData(sent)}","programIdIndex":5,"stackHeight":2}]}]`;
  return {
    version: '1',
    signatures: [transfer.signature],
    keys: [
      from.owner,
      to.owner,
      from.account,
      to.account,
      transfer.program,
      SYSTEM_PROGRAM,
      TOKEN_PROGRAM,
    ],
    header: [1, 0, 3],
    instructions: [{ program: 4, accounts: [0, 1, 5, 6, 2, 3], data: '5' }],
    inner,
    lamports: [
      [payerBefore, 0n],
      [toBefore, toBefore + sent],
      [closedRent, 0n],
      [TOKEN_ACCOUNT_RENT, TOKEN_ACCOUNT_RENT],
      [1_141_440n, 1_141_440n],
      [1n, 1n],
      [251_230_698n, 251_230_698n],
    ],
    preTokens: [
      { index: 2, mint, owner: from.owner, amount: from.before, decimals: 6 },
      { index: 3, mint, owner: to.owner, amount: to.before, decimals: 6 },
    ],
    postTokens: [{ index: 3, mint, owner: to.owner, amount: to.before + from.before, decimals: 6 }],
    fee,
    config: v1Config(priorityFee, 8_315),
  };
}

export interface LookupPayout {
  readonly version?: string;
  readonly signature: string;
  /** Signs and pays: the one key that signs. */
  readonly payer: string;
  /** The program that pays out, a key in the message as every program is. */
  readonly program: string;
  /** The lookup table the other three accounts are loaded from. */
  readonly table: string;
  /** Loaded writable, in this order: the account paid, then the vault that pays. */
  readonly to: string;
  readonly vault: string;
  /** Loaded read-only: named by the transaction, never changed. */
  readonly bystander: string;
  readonly lamports: bigint;
}

/**
 * A program pays `lamports` from its vault to `to`, every account but the
 * payer and the program loaded from a lookup table, in the v0 layout
 * observed: `addressTableLookups` in the message, `meta.loadedAddresses`
 * with writable and read-only addresses, and balances in the order keys,
 * loaded writable, loaded read-only.
 */
export function lookupPayout(payout: LookupPayout): AnswerParts {
  const vaultBefore = 50_000_000n;
  return {
    version: payout.version ?? '0',
    signatures: [payout.signature],
    keys: [payout.payer, payout.program],
    header: [1, 0, 1],
    instructions: [{ program: 1, accounts: [3, 2, 4], data: systemTransferData(payout.lamports) }],
    lamports: [
      [10_000_000n, 10_000_000n - BASE_FEE],
      [1_141_440n, 1_141_440n],
      [0n, payout.lamports],
      [vaultBefore, vaultBefore - payout.lamports],
      [7_000_000n, 7_000_000n],
    ],
    fee: BASE_FEE,
    loaded: { writable: [payout.to, payout.vault], readonly: [payout.bystander] },
    lookups: `[{"accountKey":"${payout.table}","readonlyIndexes":[0],"writableIndexes":[16,15]}]`,
  };
}
