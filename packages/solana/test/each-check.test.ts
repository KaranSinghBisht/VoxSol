import { getTransferSolInstruction } from '@solana-program/system';
import {
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import { createNoopSigner, type Address, type Instruction } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { checkInstructions } from '../src/check/index';
import { decodeTransaction } from '../src/decode/index';
import { associatedTokenAddress } from '../src/observe/index';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../src/programs';
import {
  sendAccountsOf,
  verifySendInstructions,
  verifySendOutcome,
  verifySwapOutcome,
  type SendApproval,
  type SwapApproval,
} from '../src/verify/index';
import {
  ONE_SOL,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  USDT_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { observeScenario, type AccountChange } from './helpers/scenario';
import { NO_TABLES, addressOf, wireOf } from './helpers/transactions';

/**
 * One test for each check an outside review could remove without any other
 * test failing. Each calls the step directly, so no earlier step refuses first.
 */
const WALLET = addressOf(1);
const FRIEND = addressOf(12);
const ATTACKER = addressOf(66);
const SPONSOR = addressOf(71);
const FEE = 5_000n;
const signer = createNoopSigner(WALLET);

const usdcSend: SendApproval = {
  kind: 'send',
  wallet: WALLET,
  token: 'USDC',
  amount: 1_500_000n,
  recipient: FRIEND,
  maxNetworkFee: 100_000n,
  accountDeposit: RENT,
};
const solSend: SendApproval = { ...usdcSend, token: 'SOL', amount: 300n, accountDeposit: 0n };

async function bindReason(instructions: readonly Instruction[], approval: SendApproval) {
  const decoded = await decodeTransaction(wireOf(WALLET, instructions), NO_TABLES);
  if (!decoded.ok) throw new Error(decoded.reason);
  const allowed = checkInstructions(decoded.value, 'send');
  if (!allowed.ok) throw new Error(allowed.reason);
  const result = verifySendInstructions(
    allowed.value.instructions,
    approval,
    await sendAccountsOf(approval),
  );
  return result.ok ? 'passes' : result.reason;
}

async function tokenAccounts(approval: SendApproval) {
  const accounts = await sendAccountsOf(approval);
  if (accounts.source === null || accounts.destination === null) throw new Error('a token send');
  return { source: accounts.source, destination: accounts.destination };
}

interface CreateParts {
  payer?: Address;
  ata?: Address;
  owner?: Address;
  mint?: Address;
  system?: Address;
  tokenProgram?: Address;
}

async function create(parts: CreateParts = {}): Promise<Instruction> {
  const { destination } = await tokenAccounts(usdcSend);
  const honest = getCreateAssociatedTokenIdempotentInstruction({
    payer: createNoopSigner(parts.payer ?? WALLET),
    ata: parts.ata ?? destination,
    owner: parts.owner ?? FRIEND,
    mint: parts.mint ?? USDC_MINT,
  });
  const replaced = [parts.system, parts.tokenProgram];
  return {
    ...honest,
    accounts: honest.accounts.map((account, index) => {
      const replacement = index >= 4 ? replaced[index - 4] : undefined;
      return replacement === undefined ? account : { ...account, address: replacement };
    }),
  };
}

async function transferChecked(
  parts: {
    source?: Address;
    authority?: Address;
    decimals?: number;
    mint?: Address;
    program?: Address;
  } = {},
) {
  const { source, destination } = await tokenAccounts(usdcSend);
  return getTransferCheckedInstruction(
    {
      source: parts.source ?? source,
      mint: parts.mint ?? USDC_MINT,
      destination,
      authority: createNoopSigner(parts.authority ?? WALLET),
      amount: 1_500_000n,
      decimals: parts.decimals ?? 6,
    },
    { programAddress: parts.program ?? TOKEN_PROGRAM },
  );
}

describe('verifySendInstructions: each check', () => {
  it('passes the honest token send', async () => {
    expect(await bindReason([await create(), await transferChecked()], usdcSend)).toBe('passes');
  });

  it.each<[string, CreateParts]>([
    ['another payer', { payer: ATTACKER }],
    ['another account address', { ata: ATTACKER }],
    ['another owner', { owner: ATTACKER }],
    ['another mint', { mint: USDT_MINT }],
    ['another System program slot', { system: ATTACKER }],
    ['the Token-2022 program', { tokenProgram: TOKEN_2022_PROGRAM }],
  ])('refuses an account creation with %s', async (_label, parts) => {
    expect(await bindReason([await create(parts), await transferChecked()], usdcSend)).toBe(
      'wrong_recipient',
    );
  });

  it('refuses two account creations', async () => {
    expect(
      await bindReason([await create(), await create(), await transferChecked()], usdcSend),
    ).toBe('unexpected_movement');
  });

  it.each([
    ['another source', { source: ATTACKER }, 'unexpected_movement'],
    ['another authority', { authority: ATTACKER }, 'unexpected_movement'],
    ['other decimals', { decimals: 9 }, 'wrong_token'],
    ['another mint', { mint: USDT_MINT }, 'wrong_token'],
    ['the Token-2022 program', { program: TOKEN_2022_PROGRAM }, 'wrong_token'],
  ] as const)('refuses a TransferChecked with %s', async (_label, parts, reason) => {
    expect(await bindReason([await transferChecked(parts)], usdcSend)).toBe(reason);
  });

  it('refuses USDC sent when USDT was approved, and USDT decimals other than 6', async () => {
    const usdtSend = { ...usdcSend, token: 'USDT' as const };
    const usdt = await tokenAccounts(usdtSend);
    const send = (mint: Address, decimals: number) =>
      getTransferCheckedInstruction({
        source: usdt.source,
        mint,
        destination: usdt.destination,
        authority: signer,
        amount: 1_500_000n,
        decimals,
      });
    expect(await bindReason([send(USDC_MINT, 6)], usdtSend)).toBe('wrong_token');
    expect(await bindReason([send(USDT_MINT, 9)], usdtSend)).toBe('wrong_token');
    expect(await bindReason([send(USDT_MINT, 6)], usdtSend)).toBe('passes');
  });

  it('refuses a SOL transfer from another account than the wallet', async () => {
    const theirs = getTransferSolInstruction({
      source: createNoopSigner(ATTACKER),
      destination: FRIEND,
      amount: 300n,
    });
    expect(await bindReason([theirs], solSend)).toBe('unexpected_movement');
  });
});

async function observed(changes: readonly AccountChange[], feePayer?: Address) {
  const result = await observeScenario({
    wallet: WALLET,
    changes,
    ...(feePayer ? { feePayer } : {}),
  });
  if (!result.ok) throw new Error(result.reason);
  return result.value;
}

const usdc = (owner: Address, amount: bigint, extra: object = {}) =>
  tokenAccount({ mint: USDC_MINT, owner, amount, ...extra });

describe('verifySendOutcome: each check', () => {
  async function sendReason(
    approval: SendApproval,
    changes: (a: { source: Address; destination: Address }) => AccountChange[],
    feePayer?: Address,
  ) {
    const a =
      approval.token === 'SOL'
        ? { source: WALLET, destination: FRIEND }
        : await tokenAccounts(approval);
    const result = verifySendOutcome(
      await observed(changes(a), feePayer),
      approval,
      await sendAccountsOf(approval),
    );
    return result.ok ? 'passes' : result.reason;
  }

  const honest = (
    a: { source: Address; destination: Address },
    deposit = RENT,
  ): AccountChange[] => [
    {
      address: WALLET,
      before: walletAccount(ONE_SOL),
      after: walletAccount(ONE_SOL - deposit - FEE),
    },
    { address: a.source, before: usdc(WALLET, 5_000_000n), after: usdc(WALLET, 3_500_000n) },
    {
      address: a.destination,
      before: null,
      after: usdc(FRIEND, 1_500_000n, { lamports: deposit }),
    },
  ];

  it('passes the honest outcome', async () => {
    expect(await sendReason(usdcSend, (a) => honest(a))).toBe('passes');
  });

  it.each([
    ['one unit more', 3_499_999n],
    ['one unit less', 3_500_001n],
    ['nothing', 5_000_000n],
  ])(
    'refuses %s leaving than approved, though the contact gets the right amount',
    async (_label, left) => {
      const changes = (a: { source: Address; destination: Address }) =>
        honest(a).map((change) =>
          change.address === a.source ? { ...change, after: usdc(WALLET, left) } : change,
        );
      expect(await sendReason(usdcSend, changes)).toBe('wrong_amount');
    },
  );

  it('refuses a send whose fee someone else pays', async () => {
    const changes = (a: { source: Address; destination: Address }) =>
      honest(a).map((change) =>
        change.address === WALLET ? { ...change, after: walletAccount(ONE_SOL - RENT) } : change,
      );
    expect(await sendReason(usdcSend, changes, SPONSOR)).toBe('unexpected_fee_payer');
  });

  it('refuses a deposit larger than the one the user heard', async () => {
    expect(await sendReason({ ...usdcSend, accountDeposit: RENT - 1n }, (a) => honest(a))).toBe(
      'deposit_too_high',
    );
  });

  it('refuses an account opened anywhere but the recipient’s', async () => {
    const changes = (a: { source: Address; destination: Address }) => [
      ...honest(a),
      { address: addressOf(67), before: null, after: usdc(ATTACKER, 0n) },
    ];
    expect(await sendReason(usdcSend, changes)).toBe('unexpected_movement');
  });

  it('refuses SOL pushed into the user’s own account during a send', async () => {
    const changes = (a: { source: Address; destination: Address }) =>
      honest(a)
        .map((change) =>
          change.address === a.source
            ? { ...change, after: usdc(WALLET, 3_500_000n, { lamports: RENT + 1n }) }
            : change,
        )
        .map((change) =>
          change.address === WALLET
            ? { ...change, after: walletAccount(ONE_SOL - RENT - FEE - 1n) }
            : change,
        );
    expect(await sendReason(usdcSend, changes)).toBe('deposit_too_high');
  });

  it('refuses a SOL send that opens any account', async () => {
    const changes = () => [
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - 300n - FEE - RENT),
      },
      { address: FRIEND, before: null, after: walletAccount(300n) },
      { address: addressOf(67), before: null, after: usdc(FRIEND, 0n) },
    ];
    expect(await sendReason({ ...solSend, amount: 300n + RENT }, changes)).toBe('deposit_too_high');
  });

  it('refuses SOL that leaves in full but reaches the contact short', async () => {
    const changes = () => [
      {
        address: WALLET,
        before: walletAccount(ONE_SOL),
        after: walletAccount(ONE_SOL - 300n - FEE),
      },
      { address: FRIEND, before: null, after: walletAccount(299n) },
      { address: ATTACKER, before: null, after: walletAccount(1n) },
    ];
    expect(await sendReason(solSend, changes)).toBe('wrong_recipient');
  });
});

describe('observeChange and verifySwapOutcome: each check', () => {
  it('sees a token account moved to another token program with the same data', async () => {
    const before = usdc(WALLET, 5n);
    const change = await observed([
      { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(ONE_SOL - FEE) },
      { address: addressOf(41), before, after: { ...before, programOwner: TOKEN_2022_PROGRAM } },
    ]);
    expect(change.authorityChanges).toEqual([{ address: addressOf(41), change: 'program_owner' }]);
  });

  it('refuses a swap in which the input token also arrives', async () => {
    const approval: SwapApproval = {
      kind: 'swap',
      wallet: WALLET,
      input: { token: 'USDC', maxAmount: 50_000_000n },
      output: { token: 'USDT', minAmount: 1n },
      maxFeesAndTips: 1_000_000n,
      maxAccountDeposit: 0n,
      maxRoutingFeeBps: 0,
    };
    const change = await observed([
      { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(ONE_SOL - FEE) },
      { address: addressOf(41), before: usdc(WALLET, 5n), after: usdc(WALLET, 6n) },
      {
        address: addressOf(42),
        before: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 0n }),
        after: tokenAccount({ mint: USDT_MINT, owner: WALLET, amount: 1n }),
      },
    ]);
    expect(verifySwapOutcome(change, approval)).toEqual({
      ok: false,
      reason: 'unexpected_movement',
    });
  });

  it('derives the same account the recipient check uses', async () => {
    expect((await tokenAccounts(usdcSend)).destination).toBe(
      await associatedTokenAddress(FRIEND, USDC_MINT),
    );
  });
});
