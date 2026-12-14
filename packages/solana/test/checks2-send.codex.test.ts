import { expect, it } from 'vitest';
import { associatedTokenAddress } from '../src/observe/index';
import { buildTokenTransfer } from '../src/send/index';
import { checkTransaction, toBalanceDiff, type SendApproval } from '../src/verify/index';
import { TOKEN_ACCOUNT_RENT, USDT_MINT, tokenAccount, walletAccount } from './helpers/accounts';
import { addMint, addTokenAccount, blockhashOf, chainRpc, fund, newChain } from './helpers/litesvm';
import { observeScenario } from './helpers/scenario';
import { NO_TABLES, addressOf } from './helpers/transactions';

const wallet = addressOf(11);
const recipient = addressOf(12);
const mint = USDT_MINT;

async function checkedUnitSend(existing: boolean) {
  const chain = newChain();
  const accountDeposit = existing ? 0n : TOKEN_ACCOUNT_RENT;
  fund(chain, wallet, 5_000_000n + accountDeposit);
  addMint(chain, mint, 6, addressOf(22));
  const source = await associatedTokenAddress(wallet, mint);
  const destination = await associatedTokenAddress(recipient, mint);
  addTokenAccount(chain, source, { mint, owner: wallet, amount: 1n });
  if (existing) addTokenAccount(chain, destination, { mint, owner: recipient, amount: 9n });

  const approval: SendApproval = {
    kind: 'send',
    token: 'USDT',
    wallet,
    recipient,
    amount: 1n,
    maxNetworkFee: 5_600n,
    accountDeposit,
  };
  const send = await buildTokenTransfer({
    ...approval,
    recipientAccount: null,
    lifetime: blockhashOf(chain),
    computeUnitPrice: 10_000n,
  });
  if (!send.ok) throw new Error(send.reason);
  expect(send.value.networkFee).toBe(5_600n);
  const checked = await checkTransaction(send.value.wire, approval, {
    loadLookupTables: NO_TABLES,
    rpc: chainRpc(chain),
  });
  if (!checked.ok) throw new Error(checked.reason);
  return { source, destination, observed: checked.value.observed };
}

it.each([true, false])(
  'previews one base unit of USDT with an existing ATA = %s',
  async (existing) => {
    const { source, destination, observed } = await checkedUnitSend(existing);
    expect(observed.wallet.lamportsAfter).toBe(5_000_000n - 5_600n);
    expect(observed.accounts.find((a) => a.address === source)?.after?.token?.amount).toBe(0n);
    expect(observed.accounts.find((a) => a.address === destination)?.after?.token).toMatchObject({
      mint,
      owner: recipient,
      amount: existing ? 10n : 1n,
    });
    const contact = { kind: 'contact' as const, name: 'Ravi', address: recipient };
    const diff = toBalanceDiff(observed, { kind: 'send', contact }, () => null);
    expect(diff.movements).toEqual([
      { mint, direction: 'out', baseUnits: 1n, value: null, counterparty: contact },
    ]);
    expect(diff.networkFee.lamports).toBe(5_600n);
    expect(diff.accountDeposit).toEqual(
      existing
        ? undefined
        : { mint, holder: 'recipient', lamports: TOKEN_ACCOUNT_RENT, value: null },
    );
  },
);

it('counts a writable non-ATA owned by the wallet with an unchanged delegate', async () => {
  const address = addressOf(73);
  const fields = { mint, owner: wallet, delegate: addressOf(74), delegatedAmount: 1n };
  const result = await observeScenario({
    wallet,
    userTokenAccounts: [await associatedTokenAddress(wallet, mint)],
    changes: [
      { address: wallet, before: walletAccount(10_000_000n), after: walletAccount(9_995_000n) },
      {
        address,
        before: tokenAccount({ ...fields, amount: 2n }),
        after: tokenAccount({ ...fields, amount: 3n }),
      },
    ],
  });
  if (!result.ok) throw new Error(result.reason);
  expect(result.value.accounts.find((a) => a.address === address)?.userControlled).toBe(true);
  expect(result.value.movements).toEqual([{ mint, arrives: 1n, leaves: 0n }]);
  expect(result.value.authorityChanges).toEqual([]);
});
