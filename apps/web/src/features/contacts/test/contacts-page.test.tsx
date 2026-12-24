// Contacts, pressed as a person presses it: adding, refusing and removing, a
// bad connection, and a server that lies about the book. The real app, its own
// routes, a real Postgres and the person's own signature (testing/whole-app.tsx).

import { generateKeyPairSigner, type Address } from '@solana/kit';
import { getAddressBook } from '@voxsol/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE, check, sheet } from '@/features/send/test/send-page';
import type { Page, PageOptions } from '@/testing/open-page';
import {
  deploy,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
  type Said,
} from '@/testing/whole-app';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', () => ({ useUpdateEmail: () => ({}) }));
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

const SAVE = 'Save with your passkey';
const REMOVE = 'Remove with your passkey';
const PAPA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' as Address;
const LISTED = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address;

let deployment: Deployment;
let person: Member;
beforeAll(async () => {
  deployment = await deploy(held, [LISTED]);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

async function openContacts(options?: Pick<PageOptions, 'locale'>): Promise<Page> {
  const page = await openApp(options);
  await page.go(options?.locale === 'hi' ? 'कॉन्टैक्ट' : 'Contacts');
  await page.reads(person.mummy);
  return page;
}

/** Fills in the form and asks for the review. */
async function review(page: Page, name: string, address: string): Promise<void> {
  if (page.buttons().includes('Add a contact')) await page.press('Add a contact');
  await page.type('Name', name);
  await page.type('Solana address', address);
  await page.press('Review');
}

/** Presses a passkey button once it can be pressed. */
async function sign(page: Page, button: string): Promise<void> {
  await page.until(() => page.buttons().includes(button) && !page.button(button).off);
  await page.press(button);
}

/** The person closes the passkey prompt every time, in the way Privy says it, until told otherwise. */
function closesPasskey(): void {
  person.session.passkey = () =>
    Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' }));
}

/** Who the server has, by name. */
async function saved(): Promise<Record<string, string>> {
  const book = await getAddressBook(deployment.database.app, person.user.id);
  return Object.fromEntries(book.contacts.map(({ name, address }) => [name, address]));
}

const family = () => ({ Mummy: person.mummy, Ravi: person.ravi, Didi: person.didi });

describe('adding someone', () => {
  it('shows their whole address first, saves it under the passkey, and they can be paid', async () => {
    const page = await openContacts();
    await review(page, '  Papa ', ` ${PAPA}\n`);
    await page.reads('Check the address');
    expect(page.words()).toContain(`Name Papa Full address ${PAPA} In payment previews 9WzD…AWWM`);
    expect(await saved()).toEqual(family());
    await sign(page, SAVE);
    await page.reads('Papa is saved.');
    await page.reads('Change 4, signed on');
    expect(person.session.asked).toBe(1);
    expect(await saved()).toEqual({ ...family(), Papa: PAPA });
    await page.go('Send');
    await check(page, { to: 'Papa', amount: '2' });
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, PAPA, 'USDC')).toBe(2_000_000n);
  });

  it.each([
    ['nothing at all', '', '', ['Enter a name.', 'Paste the address.']],
    ['a phone number', 'Papa 98765 43210', PAPA, ["can't contain a phone or account number."]],
    ['letters of two alphabets', 'Pаpa', PAPA, ['Write the name in one script']],
    ['a name already there, in other letters', 'MUMMY', PAPA, ['You already have a contact']],
    ['an address with a wrong letter', 'Papa', PAPA.replace('9', '0'), ["isn't a Solana address"]],
  ])('refuses %s, and keeps what was typed', async (_what, name, address, problems) => {
    const page = await openContacts();
    await review(page, name, address);
    for (const problem of problems) expect(page.words()).toContain(problem);
    expect(page.buttons()).not.toContain(SAVE);
    expect([page.holds('Name'), page.holds('Solana address')]).toEqual([name, address]);
    expect(await saved()).toEqual(family());
  });

  it('refuses their own wallet', async () => {
    const page = await openContacts();
    await review(page, 'Me', person.main.address);
    expect(page.words()).toContain("This is your own wallet's address.");
  });

  it('never saves an address on the sanctions list', async () => {
    const page = await openContacts();
    await review(page, 'Someone', LISTED);
    await sign(page, SAVE);
    await page.reads("VoxSol can't save this address.");
    expect(await saved()).toEqual(family());
  });

  it('saves nothing when the passkey is closed, and the same button asks again', async () => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    closesPasskey();
    await sign(page, SAVE);
    await page.reads('You closed the passkey prompt');
    expect(await saved()).toEqual(family());
    expect(person.wire.asked).not.toContain('POST /api/contacts/changes');
    person.session.passkey = () => Promise.resolve();
    await sign(page, SAVE);
    await page.reads('Papa is saved.');
  });

  it('goes back to the form as it was, and away without saving', async () => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    await page.press('Back');
    expect([page.holds('Name'), page.holds('Solana address')]).toEqual(['Papa', PAPA]);
    await page.press('Cancel');
    expect(page.buttons()).toContain('Add a contact');
    expect(person.session.asked).toBe(0);
    expect(await saved()).toEqual(family());
  });
});

describe('a book another phone changed first', () => {
  let nani: Address;
  beforeEach(async () => {
    nani = (await generateKeyPairSigner()).address;
  });

  it('is shown before anything is saved over it, and the same button then works', async () => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    await person.contacts('add', 'Nani', nani);
    await sign(page, SAVE);
    await page.reads('Your contacts changed on another device.');
    await page.reads(nani);
    expect(await saved()).toEqual({ ...family(), Nani: nani });
    await sign(page, SAVE);
    await page.reads('Papa is saved.');
    expect(await saved()).toEqual({ ...family(), Nani: nani, Papa: PAPA });
  });

  it('says so when the name went to somebody else', async () => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    await person.contacts('add', 'Papa', nani);
    await sign(page, SAVE);
    await page.reads('You already have a contact with this name.');
    expect(page.holds('Solana address')).toBe(PAPA);
    expect(await saved()).toEqual({ ...family(), Papa: nani });
  });

  it('is fine when the same person was added there: they are saved', async () => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    await person.contacts('add', 'Papa', PAPA);
    await sign(page, SAVE);
    await page.reads('Papa is saved.');
    expect(page.buttons()).toContain('Add a contact');
    expect(await saved()).toEqual({ ...family(), Papa: PAPA });
  });
});

describe('removing someone', () => {
  it('asks first, then removes them under the passkey, and they can be paid no more', async () => {
    const page = await openContacts();
    await page.press('Remove Ravi');
    expect(page.words()).toContain('Remove Ravi (');
    expect(await saved()).toEqual(family());
    await sign(page, REMOVE);
    await page.until(() => !page.words().includes(person.ravi));
    expect(person.session.asked).toBe(1);
    expect(await saved()).toEqual({ Mummy: person.mummy, Didi: person.didi });
    await page.go('Send');
    await page.reads('Check the transaction');
    await expect(page.choose('To', 'Ravi')).rejects.toThrow('There is no "Ravi"');
  });

  it('keeps them when the person thinks better of it, or closes the passkey', async () => {
    const page = await openContacts();
    await page.press('Remove Ravi');
    await page.press('Cancel');
    expect(page.buttons()).not.toContain(REMOVE);
    await page.press('Remove Ravi');
    closesPasskey();
    await sign(page, REMOVE);
    await page.reads('You closed the passkey prompt');
    expect(await saved()).toEqual(family());
  });
});

describe('two names that look the same, saved by an older version of the app', () => {
  it('are both kept from being paid until one is removed', async () => {
    await person.contacts('add', 'Di di', PAPA);
    const page = await openContacts();
    expect(page.words().split("Another contact's name looks the same")).toHaveLength(3);
    await page.go('Send');
    await page.reads('Check the transaction');
    await expect(page.choose('To', 'Didi')).rejects.toThrow('There is no "Didi"');
    await page.go('Contacts');
    await page.reads(person.mummy);
    await page.press('Remove Di di');
    await sign(page, REMOVE);
    await page.until(() => !page.words().includes("Another contact's name looks the same"));
    await page.go('Send');
    await page.reads('Check the transaction');
    await page.choose('To', 'Didi');
    expect(page.holds('To')).toBe('Didi');
  });
});

describe('a bad connection', () => {
  const BOOK = 'GET /api/contacts';
  const CHANGE = 'POST /api/contacts/changes';

  it.each([
    ['never reached the server', 'question'],
    ['was saved, though the page never heard', 'answer'],
  ] as const)('a change that %s: the same button ends with it saved once', async (_what, which) => {
    const page = await openContacts();
    await review(page, 'Papa', PAPA);
    person.wire.loses = (asked) => (asked === CHANGE ? which : null);
    await sign(page, SAVE);
    await page.reads("Couldn't reach VoxSol. Please try again.");
    person.wire.loses = null;
    await sign(page, SAVE);
    await page.reads('Papa is saved.');
    expect(await saved()).toEqual({ ...family(), Papa: PAPA });
  });

  it('a removal that was saved, though the page never heard: they are gone either way', async () => {
    const page = await openContacts();
    await page.press('Remove Ravi');
    person.wire.loses = (asked) => (asked === CHANGE ? 'answer' : null);
    await sign(page, REMOVE);
    await page.reads("Couldn't reach VoxSol. Please try again.");
    person.wire.loses = null;
    await sign(page, REMOVE);
    await page.until(() => !page.words().includes(person.ravi));
    expect(await saved()).toEqual({ Mummy: person.mummy, Didi: person.didi });
  });

  it('a book that could not be read is read when asked again', async () => {
    person.wire.loses = (asked) => (asked === BOOK ? 'question' : null);
    const page = await openApp();
    await page.go('Contacts');
    await page.reads("Couldn't load your contacts.");
    expect(page.buttons()).not.toContain('Add a contact');
    person.wire.loses = null;
    await page.press('Try again');
    await page.reads(person.mummy);
  });
});

describe('a server that lies about the book', () => {
  interface Row {
    readonly name: string;
    readonly address: string;
  }
  type Book = Said & { readonly contacts: readonly Row[]; readonly latestChange: Said };

  const lies: readonly [string, (book: Book) => Said, string][] = [
    [
      "puts another address under Mummy's name",
      (book) => ({
        ...book,
        contacts: book.contacts.map((each) =>
          each.name === 'Mummy' ? { ...each, address: PAPA } : each,
        ),
      }),
      "Your address book isn't the one you last signed",
    ],
    [
      'adds somebody',
      (book) => ({ ...book, contacts: [...book.contacts, { name: 'Papa', address: PAPA }] }),
      "Your address book isn't the one you last signed",
    ],
    [
      'leaves somebody out',
      (book) => ({ ...book, contacts: book.contacts.slice(1) }),
      "Your address book isn't the one you last signed",
    ],
    [
      'says the book was never signed',
      (book) => ({ ...book, latestChange: null }),
      "Your address book isn't the one you last signed",
    ],
    [
      'makes up a change the wallet never signed',
      (book) => ({ ...book, latestChange: { ...book.latestChange, change: 9 } }),
      "doesn't carry your valid signature",
    ],
  ];

  it.each(lies)('and %s: nobody in it is used', async (_what, lie, words) => {
    person.wire.lie = (asked, said) => (asked === 'GET /api/contacts' ? lie(said as Book) : said);
    const page = await openApp();
    await page.go('Contacts');
    await page.reads(words);
    expect(page.words()).toContain('Please write to support@voxsol.app.');
    expect(page.words()).not.toContain('Mummy');
    expect(page.buttons()).not.toContain('Add a contact');
    await page.go('Send');
    await page.reads("Your address book can't be used, so you can't send right now.");
    expect(page.buttons()).not.toContain('Check the transaction');
  });

  it('and brings back someone the person removed: this phone has seen a newer book', async () => {
    let old: Said | null = null;
    person.wire.lie = (asked, said) => {
      if (asked === 'GET /api/contacts') old ??= said;
      return said;
    };
    const page = await openContacts();
    await page.press('Remove Ravi');
    await sign(page, REMOVE);
    await page.until(() => !page.words().includes(person.ravi));
    person.wire.lie = (asked, said) => (asked === 'GET /api/contacts' ? (old ?? said) : said);
    await page.go('Home');
    await page.go('Contacts');
    await page.reads(
      "VoxSol's server sent an older address book than this device has already seen",
    );
    expect(page.words()).not.toContain(person.ravi);
  });
});

describe('in Hindi', () => {
  it('saves someone, from the form to the list', async () => {
    const page = await openContacts({ locale: 'hi' });
    await page.press('कॉन्टैक्ट जोड़ें');
    await page.type('नाम', 'पापा');
    await page.type('Solana पता', PAPA);
    await page.press('जाँचें');
    await page.reads('पता जाँचें');
    await sign(page, 'अपनी पासकी से सेव करें');
    await page.reads('पापा सेव हो गया।');
    expect(await saved()).toEqual({ ...family(), पापा: PAPA });
    expect(page.words()).not.toMatch(/Contacts|Save|Name /);
  });
});
