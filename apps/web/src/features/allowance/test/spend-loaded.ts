import { readAllowance } from '@voxsol/allowance';
import type { Beta } from '@voxsol/allowance/testing';
import { readBalances } from '../balances';
import type { SpendLoaded } from '../gate/spend-types';
import { accountAt } from './spend-chain';

/** For tests: what the gate reads before a spend, taken from the accounts as they are now. */
export async function loadSpend(beta: Beta): Promise<SpendLoaded> {
  const config = beta.plan.accounts.config;
  const account = accountAt(beta.svm, config);
  const device = accountAt(beta.svm, beta.device.address);
  if (account === null || device === null) throw new Error('allowance missing');
  const slot = beta.svm.getClock().slot;
  const balances = await readBalances(config, beta.main.address, {
    account: (at) => Promise.resolve(accountAt(beta.svm, at)),
    accounts: (addresses) =>
      Promise.resolve({
        slot: beta.svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(beta.svm, at)),
      }),
    rentExemption: (length) =>
      Promise.resolve(beta.svm.minimumBalanceForRentExemption(BigInt(length))),
  });
  if (!balances.ok) throw new Error('balances');
  return {
    config,
    bytes: account.data,
    slot,
    view: readAllowance(account.data, slot),
    balances: balances.balances,
    pin: { ok: true, slot },
    preset: beta.plan.preset,
    feeLamports: device.lamports,
    device: beta.device.address,
    session: beta.main.address,
  };
}
