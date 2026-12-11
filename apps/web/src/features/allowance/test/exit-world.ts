import { generateKeyPairSigner, lamports, type Address, type KeyPairSigner } from '@solana/kit';
import {
  findSwigAccounts,
  getAddRoleInstruction,
  getCreateSwigInstruction,
  planSetup,
} from '@voxsol/allowance';
import {
  betaInput,
  createSvm,
  DOLLAR,
  expectOk,
  fundAta,
  makeContacts,
  send,
  sendAll,
  setAllMints,
  SOL,
  USDC,
  USDT,
} from '@voxsol/allowance/testing';
import type { LiteSVM } from 'litesvm';
import { readBalances, type AllowanceBalances } from '../balances';
import { allowanceId, discoverAllowances } from '../discover';
import type { ExitFacts } from '../gate/types';
import { createLiteChain, type LiteChain } from './litesvm-chain';

/**
 * An allowance at the id discovery derives for this wallet, index 0.
 * `setUpBeta` uses a random id, which discovery will not find.
 */
export interface ExitWorld {
  readonly svm: LiteSVM;
  readonly main: KeyPairSigner;
  readonly config: Address;
  readonly wallet: Address;
}

async function fundMain(svm: LiteSVM, main: KeyPairSigner): Promise<void> {
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 100n * DOLLAR);
  await fundAta(svm, main.address, USDT, 100n * DOLLAR);
}

/** Root only: created with the derived id, then given SOL at the wallet address. */
export async function rootWorld(): Promise<ExitWorld> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  await fundMain(svm, main);
  const id = await allowanceId(main.address, 0);
  const created = await getCreateSwigInstruction({ payer: main, id, root: main.address });
  expectOk(await send(svm, main, [created.instruction]));
  svm.airdrop(created.accounts.wallet, lamports(SOL / 10n));
  return { svm, main, config: created.accounts.config, wallet: created.accounts.wallet };
}

/** The beta setup, at the derived id, so the gate can discover it. */
export async function betaWorld(): Promise<ExitWorld> {
  const svm = createSvm();
  setAllMints(svm);
  const main = await generateKeyPairSigner();
  const device = await generateKeyPairSigner();
  await fundMain(svm, main);
  const contacts = await makeContacts(svm, 3);
  const id = await allowanceId(main.address, 0);
  const planned = await planSetup({ ...betaInput(main, device, contacts), id });
  if (!planned.ok) throw new Error(planned.refusal.code);
  for (const outcome of await sendAll(svm, planned.value.transactions, main)) expectOk(outcome);
  const accounts = await findSwigAccounts(id);
  return { svm, main, config: accounts.config, wallet: accounts.wallet };
}

/** One role this app did not plan: a SOL limit for a key that is not the device. */
export async function addForeignRole(world: ExitWorld): Promise<void> {
  const stranger = await generateKeyPairSigner();
  expectOk(
    await send(world.svm, world.main, [
      getAddRoleInstruction({
        swig: world.config,
        payer: world.main,
        actingRoleId: 0,
        actingAuthority: world.main,
        authority: stranger.address,
        actions: [{ kind: 'solLimit', amount: 1n }],
      }),
    ]),
  );
}

export function chainOf(world: ExitWorld): LiteChain {
  return createLiteChain(world.svm);
}

/** What an exit reads here: the balances are always known. */
export type WorldFacts = ExitFacts & { readonly balances: AllowanceBalances };

/** Facts from discovery and the balance reader, not from numbers the test invented. */
export async function factsOf(world: ExitWorld): Promise<WorldFacts> {
  const read = (addresses: readonly Address[]) =>
    Promise.resolve({
      slot: world.svm.getClock().slot,
      accounts: addresses.map((address) => accountOf(world.svm, address)),
    });
  const discovery = await discoverAllowances(world.main.address, read);
  if (!discovery.ok) throw new Error('discovery unavailable');
  const account = discovery.accounts.find(
    (item) => item.kind === 'ours' && item.config === world.config,
  );
  if (account === undefined || account.kind !== 'ours')
    throw new Error('derived account is not ours');
  const balances = await readBalances(account.config, world.main.address, {
    account: (address) => Promise.resolve(accountOf(world.svm, address)),
    accounts: read,
    rentExemption: (dataLength) =>
      Promise.resolve(world.svm.minimumBalanceForRentExemption(BigInt(dataLength))),
  });
  if (!balances.ok) throw new Error('balances unavailable');
  return { account, balances: balances.balances, session: world.main.address };
}

function accountOf(svm: LiteSVM, address: Address) {
  const account = svm.getAccount(address);
  if (!account.exists) return null;
  return {
    lamports: account.lamports,
    programOwner: account.programAddress,
    executable: account.executable,
    data: Uint8Array.from(account.data),
  };
}
