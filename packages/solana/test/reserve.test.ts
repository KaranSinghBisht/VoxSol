import { describe, expect, it } from 'vitest';
import { sendAccountsOf, verifySendOutcome, type SendApproval } from '../src/verify/index';
import {
  ONE_SOL,
  TOKEN_ACCOUNT_RENT as RENT,
  USDC_MINT,
  tokenAccount,
  walletAccount,
} from './helpers/accounts';
import { observeScenario, type AccountChange } from './helpers/scenario';
import { addressOf } from './helpers/transactions';

/**
 * The SOL reserve: SOL the user spends other than the network fee and
 * priority fee (transfers, wraps, account deposits) must leave at least
 * 0.005 SOL in the wallet; the fee itself may come out of the reserve.
 */
const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const FEE = 5_000n;
const UNDER_RESERVE = 4_000_000n; // 0.004 SOL

const USDC_SEND: SendApproval = {
  kind: 'send',
  wallet: WALLET,
  token: 'USDC',
  amount: 1_500_000n,
  recipient: FRIEND,
  maxNetworkFee: 100_000n,
  accountDeposit: RENT,
};

const solSend = (amount: bigint): SendApproval => ({
  ...USDC_SEND,
  token: 'SOL',
  amount,
  accountDeposit: 0n,
});

const usdc = (owner: typeof WALLET, amount: bigint) =>
  tokenAccount({ mint: USDC_MINT, owner, amount });

async function reasonFor(approval: SendApproval, changes: readonly AccountChange[]) {
  const observed = await observeScenario({ wallet: WALLET, changes });
  if (!observed.ok) throw new Error(observed.reason);
  const result = verifySendOutcome(observed.value, approval, await sendAccountsOf(approval));
  return result.ok ? 'passes' : result.reason;
}

/** A USDC send from a wallet holding 0.004 SOL; `opens` says whether it opens Friend's account. */
async function usdcSendUnderReserve(opens: boolean): Promise<AccountChange[]> {
  const { source, destination } = await sendAccountsOf(USDC_SEND);
  if (source === null || destination === null) throw new Error('a token send has accounts');
  const deposit = opens ? RENT : 0n;
  return [
    {
      address: WALLET,
      before: walletAccount(UNDER_RESERVE),
      after: walletAccount(UNDER_RESERVE - deposit - FEE),
    },
    { address: source, before: usdc(WALLET, 5_000_000n), after: usdc(WALLET, 3_500_000n) },
    {
      address: destination,
      before: opens ? null : usdc(FRIEND, 0n),
      after: usdc(FRIEND, 1_500_000n),
    },
  ];
}

/** A SOL send that leaves `left` lamports in the wallet after the amount, before the fee. */
function solSendLeaving(left: bigint): AccountChange[] {
  return [
    { address: WALLET, before: walletAccount(ONE_SOL), after: walletAccount(left - FEE) },
    { address: FRIEND, before: null, after: walletAccount(ONE_SOL - left) },
  ];
}

describe('the SOL reserve', () => {
  it('passes a token send from a wallet holding 0.004 SOL whose only SOL cost is the fee', async () => {
    expect(await reasonFor(USDC_SEND, await usdcSendUnderReserve(false))).toBe('passes');
  });

  it('refuses the same send when it also pays a token account deposit', async () => {
    expect(await reasonFor(USDC_SEND, await usdcSendUnderReserve(true))).toBe('sol_reserve');
  });

  it('refuses a SOL send that would leave 0.0049 SOL after the amount', async () => {
    const left = 4_900_000n;
    expect(await reasonFor(solSend(ONE_SOL - left), solSendLeaving(left))).toBe('sol_reserve');
  });

  it('passes a SOL send that leaves exactly 0.005 SOL, then takes the fee from it', async () => {
    const left = 5_000_000n;
    expect(await reasonFor(solSend(ONE_SOL - left), solSendLeaving(left))).toBe('passes');
  });
});
