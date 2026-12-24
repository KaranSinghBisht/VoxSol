import {
  address,
  generateKeyPairSigner,
  lamports,
  type Address,
  type KeyPairSigner,
} from '@solana/kit';
import { allowanceId, findAllowanceTokenAccount, findSwigAccounts } from '@voxsol/allowance';
import {
  createSvm,
  DOLLAR,
  fundAta,
  makeContacts,
  setAllMints,
  SOL,
  USDC,
  USDT,
  WSOL,
} from '@voxsol/allowance/testing';
import type { ReactNode } from 'react';
import { servedBook } from '@/features/contacts/test/helpers';
import { openPage, type Page, type PageOptions } from '@/testing/open-page';
import { ExitSection } from '../exit/exit-section';
import { SetupSheet } from '../setup/sheet';
import { ASHA, openBrowser, type Browser } from './browser-world';
import { postSolPrice, setChainTime } from './lite-node';
import { passkeyOf, type Passkey } from './passkey-world';
import { accountAt } from './spend-chain';
import { amountOf } from './spend-craft';

/** Someone with money, three saved contacts, and no allowance yet. */
export interface Newcomer extends Browser {
  readonly main: KeyPairSigner;
  readonly passkey: Passkey;
  readonly mummy: Address;
  readonly ravi: Address;
  readonly didi: Address;
  /** The addresses their first allowance will have. */
  readonly config: Address;
  readonly wallet: Address;
}

export async function newcomer(keeps = true, key?: KeyPairSigner): Promise<Newcomer> {
  const svm = createSvm();
  setAllMints(svm);
  const main = key ?? (await generateKeyPairSigner());
  svm.airdrop(main.address, lamports(10n * SOL));
  await fundAta(svm, main.address, USDC, 100n * DOLLAR);
  await fundAta(svm, main.address, USDT, 100n * DOLLAR);
  const [mummy, ravi, didi] = await makeContacts(svm, 3);
  if (mummy === undefined || ravi === undefined || didi === undefined) {
    throw new Error('There are no contacts.');
  }
  setChainTime(svm, BigInt(Math.floor(Date.now() / 1000)));
  postSolPrice(svm);
  const { config, wallet } = await findSwigAccounts(await allowanceId(main.address, 0));
  return {
    ...openBrowser(svm, keeps),
    main,
    passkey: passkeyOf(main),
    mummy: mummy.owner.address,
    ravi: ravi.owner.address,
    didi: didi.owner.address,
    config,
    wallet,
  };
}

/** Opens a screen in this browser, and VoxSol's server gives it the signed address book. */
async function withBook(
  person: Newcomer,
  screen: ReactNode,
  options: Pick<PageOptions, 'locale'>,
): Promise<Page> {
  const { main, around, server } = person;
  const page = await openPage(screen, { ...options, around });
  const book = await servedBook(
    [
      { action: 'add', name: 'Mummy', address: person.mummy },
      { action: 'add', name: 'Ravi', address: person.ravi },
      { action: 'add', name: 'Didi', address: person.didi },
    ],
    { keys: main.keyPair, address: main.address },
  );
  await page.act(() => {
    server.findLast((row) => row.path === '/api/contacts')?.answer(200, book);
  });
  return page;
}

/** Opens Home's setup card in this browser. */
export function openSetup(
  person: Newcomer,
  options: Pick<PageOptions, 'locale'> = {},
): Promise<Page> {
  return withBook(person, <SetupSheet userId={ASHA} wallet={person.main.address} />, options);
}

/** The card's own button. */
export const OPEN_SETUP = 'Set it up';

/** From the card to the amounts, choosing Mummy, or everyone there is. */
export async function toAmounts(person: Newcomer, page: Page, everyone = false): Promise<void> {
  await page.reads('Let an AI spend for you, within limits');
  await page.press(OPEN_SETUP);
  await page.press('Continue');
  await page.reads(person.mummy);
  await page.press(`Mummy ${person.mummy}`);
  if (everyone) {
    await page.press(`Ravi ${person.ravi}`);
    await page.press(`Didi ${person.didi}`);
  }
  await page.press('Continue');
  await page.reads('At most');
}

/** On from there with 5 USDC and 0.03 SOL, to the first step the person approves. */
export async function toFirstApproval(
  person: Newcomer,
  page: Page,
  everyone = false,
): Promise<void> {
  await toAmounts(person, page, everyone);
  await page.type('USDC', '5');
  await page.type('SOL', '0.03');
  await page.press('Continue');
  await page.reads(`You will be asked to approve ${everyone ? '3' : '2'} times`);
  await page.press('Continue');
  await page.reads(FIRST);
}

/** What only the first step's sheet says: it leaves the AI its fee money. */
export const FIRST = 'Stays with the AI for fees 0.01 SOL';
/** What only the second step's sheet says: the rent of the permission to pay. */
export const SECOND = 'Set aside for rent 0.0042672 SOL';

/** What the wallet named holds of a token, or null when it has no account for it. */
export async function holdingOf(
  person: Newcomer,
  owner: 'main' | 'allowance',
  token: 'SOL' | 'USDC',
): Promise<bigint | null> {
  const { svm } = person.node;
  const mint = token === 'SOL' ? WSOL : USDC;
  const holder = owner === 'main' ? person.main.address : person.wallet;
  const account = accountAt(svm, await findAllowanceTokenAccount(address(holder), mint));
  return account === null ? null : amountOf(account);
}

/** Sets the allowance up from the card to the end, and leaves the page. */
export async function setUp(person: Newcomer): Promise<void> {
  const page = await openSetup(person);
  await toFirstApproval(person, page);
  await page.press('Approve');
  await page.reads(SECOND);
  await page.press('Approve');
  await page.reads('The allowance is set up.');
  await page.leave();
}

/** The card that stops the AI and brings the money home, in this browser. */
export function openExits(
  person: Newcomer,
  options: Pick<PageOptions, 'locale'> = {},
): Promise<Page> {
  const { main, around } = person;
  return openPage(<ExitSection userId={ASHA} wallet={main.address} />, { ...options, around });
}

/** Both allowance cards on one screen, as Home shows them. */
export function openHome(
  person: Newcomer,
  options: Pick<PageOptions, 'locale'> = {},
): Promise<Page> {
  const wallet = person.main.address;
  return withBook(
    person,
    <>
      <SetupSheet userId={ASHA} wallet={wallet} />
      <ExitSection userId={ASHA} wallet={wallet} />
    </>,
    options,
  );
}
