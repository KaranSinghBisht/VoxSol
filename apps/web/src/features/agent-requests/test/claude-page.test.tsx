// What Claude asks for, over the whole of VoxSol: it asks, the person looks,
// and pays or doesn't. The real app, the MCP route as Claude's servers call
// it, a real Postgres and the person's own signature (testing/whole-app.tsx,
// testing/claude.tsx). Connecting it is in mcp/consent/test/consent-page.test.tsx.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
import { fakeWaits } from '@/features/allowance/test/waits';
import * as sends from '@/features/send/test/send-page';
import * as swaps from '@/features/swap/test/swap-page';
import { ageAgentRequest } from '@/server/test/support/test-database';
import { asksToPay, connectedClaude, standing, type Claude, type Told } from '@/testing/claude';
import type { Page, PageOptions } from '@/testing/open-page';
import {
  comesTo,
  deploy,
  goesOn,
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

let deployment: Deployment;
let person: Member;
let claude: Claude;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
  claude = await connectedClaude();
});

const FIVE = { amount: { value: '5', unit: 'token' } } as const;
const TO_MUMMY = 'Claude asks: send 5 USDC to Mummy';
const NOTE = 'Claude asked for this. Check it before you continue.';

/** Home, with what Claude asked for on it. */
async function homeSays(words: string, options?: Pick<PageOptions, 'locale'>): Promise<Page> {
  const page = await openApp(options);
  await page.reads(words);
  return page;
}

/** Answers one request, whose buttons a screen reader names with it. */
const answer = (page: Page, button: 'Review' | 'No thanks', words: string) =>
  page.press(`${button} ${words}`);

/** Looks at a payment Claude asked for, as far as Send filled in with it. */
async function review(page: Page, words = TO_MUMMY): Promise<void> {
  await answer(page, 'Review', words);
  await page.reads(NOTE);
}

/** The same, as far as the sheet. */
async function toSheet(page: Page): Promise<void> {
  await review(page);
  await page.press('Check the transaction');
  await sends.sheet(page);
}

const idIn = ({ fields }: Told) => String(fields.id);
const looks = () => person.wire.asked.filter((each) => each === 'GET /api/agent').length;

/** After `fakeWaits`: Home asks what is waiting when it opens, and every ten seconds by its own clock. */
async function looksAgain(page: Page): Promise<void> {
  const before = looks();
  await goesOn(person, page, () => looks() > before && person.wire.asking === 0);
}

describe('a payment Claude asks for', () => {
  it('waits on Home, fills in Send, and moves money only under the passkey', async () => {
    const asked = await asksToPay(claude, 'Mummy', FIVE);
    expect(asked.fields).toMatchObject({
      status: 'waiting',
      summary: `Send 5 USDC to the contact ending ${person.mummy.slice(-4)}`,
      note: 'Nothing has moved. The user must approve it in VoxSol.',
    });
    expect(await standing(claude)).toBe('waiting');
    const page = await homeSays(TO_MUMMY);
    expect(page.words()).toContain('Nothing moves unless you approve it. Waits 9 more minutes.');

    await review(page);
    expect(await sends.form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '5' });
    await page.press('Check the transaction');
    await sends.sheet(page);
    expect(sends.sheetWords(page)).toContain('You send 5 USDC (about ₹450)');
    expect(await standing(claude)).toBe('being approved');
    expect(person.session.asked).toBe(0);

    await page.press(sends.APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(5_000_000n);
    expect(person.session.asked).toBe(1);
    expect(await standing(claude)).toBe('done');
    await page.press('Send another');
    expect(await sends.form(page)).toMatchObject({ amount: '' });
    expect(page.words()).not.toMatch(/Claude asked|This request/);
    await page.go('Home');
    await page.reads('Total value');
    expect(page.words()).not.toContain('Claude asks');
  });

  it('can be given in rupees, which the form keeps', async () => {
    await asksToPay(claude, 'Ravi', { amount: { value: '900', unit: 'inr' } });
    const page = await homeSays('Claude asks: send ₹900 of USDC to Ravi');
    await review(page, 'Claude asks: send ₹900 of USDC to Ravi');
    expect(page.holds('Amount in')).toBe('Rupees (₹)');
    await page.press('Check the transaction');
    await sends.sheet(page);
    await page.press(sends.APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, person.ravi, 'USDC')).toBe(10_000_000n);
  });

  it('is told as done though the person closed VoxSol right after approving', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays(TO_MUMMY);
    await toSheet(page);
    person.node.hold = true;
    await page.press(sends.APPROVE);
    await page.until(() => person.node.sent.length === 1 && person.wire.asking === 0);
    await page.leave();
    expect(await standing(claude)).toBe('on its way');
    person.node.land();
    expect(await standing(claude)).toBe('done');
    const { fields } = await claude.uses('get_activity');
    expect(fields.activity).toMatchObject([
      {
        kind: 'send',
        status: 'done',
        contactEnding: person.mummy.slice(-4),
        movements: [{ direction: 'out', token: 'USDC', amount: '5' }],
      },
    ]);
  });

  it('is asked in Hindi of someone who reads Hindi', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays('Claude पूछता है: Mummy को 5 USDC भेजें', { locale: 'hi' });
    expect(page.words()).toContain('जब तक आप मंज़ूरी न दें');
  });
});

describe('a swap Claude asks for', () => {
  it('fills in Swap, and is approved the same way', async () => {
    const input = { from: 'USDC', to: 'SOL', amount: { value: '15', unit: 'token' } };
    const asked = await claude.uses('propose_swap', input);
    expect(asked.fields).toMatchObject({ status: 'waiting', summary: 'Swap 15 USDC to SOL' });
    const page = await homeSays('Claude asks: swap 15 USDC to SOL');
    await review(page, 'Claude asks: swap 15 USDC to SOL');
    expect(await swaps.form(page)).toEqual({ from: 'USDC', to: 'SOL', amount: '15' });
    await page.press(swaps.CHECK);
    await swaps.sheet(page);
    person.node.hold = true;
    await page.press(swaps.APPROVE);
    await page.until(() => person.node.sent.length === 1 && person.wire.asking === 0);
    await page.leave();
    expect(await standing(claude)).toBe('on its way');
    person.node.land();
    expect(await standing(claude)).toBe('done');
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(85_000_000n);
  });
});

describe('a request that is not paid', () => {
  it('goes away with No thanks, and Claude is told', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays(TO_MUMMY);
    await answer(page, 'No thanks', TO_MUMMY);
    await page.until(() => !page.words().includes('Claude asks') && person.wire.asking === 0);
    expect(await standing(claude)).toBe('declined');
    expect(person.session.asked).toBe(0);
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(0n);
  });

  it('comes back when No thanks was lost on the way', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays(TO_MUMMY);
    person.wire.loses = (asked) => (asked.endsWith('/decline') ? 'question' : null);
    await answer(page, 'No thanks', TO_MUMMY);
    await page.reads("That couldn't be declined. It is still waiting.");
    await page.reads(TO_MUMMY);
    expect(await standing(claude)).toBe('waiting');
  });

  it('leaves Home when Claude takes it back', async () => {
    const asked = await asksToPay(claude, 'Mummy', FIVE);
    fakeWaits();
    const page = await openApp();
    await comesTo(person, page, TO_MUMMY);
    const taken = await claude.uses('cancel_request', { id: idIn(asked) });
    expect(taken.refused).toBe(false);
    await looksAgain(page);
    expect(page.words()).not.toContain('Claude asks');
    expect(await standing(claude)).toBe('cancelled');
  });

  it('is over in the form already open when Claude takes it back, and is not theirs to carry on with', async () => {
    const asked = await asksToPay(claude, 'Mummy', FIVE);
    fakeWaits();
    const page = await openApp();
    await comesTo(person, page, TO_MUMMY);
    await review(page);
    await claude.uses('cancel_request', { id: idIn(asked) });
    await looksAgain(page);
    await page.reads('This request no longer stands.');
    expect(page.words()).not.toContain('carry on');
  });

  it('runs out after ten minutes, also in the form already open', async () => {
    const asked = await asksToPay(claude, 'Mummy', FIVE);
    fakeWaits();
    const page = await openApp();
    await comesTo(person, page, TO_MUMMY);
    await review(page);
    const clock = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => clock() + 11 * 60_000);
    await ageAgentRequest(deployment.database, idIn(asked), 11);
    await page.reads('This request ran out. You can carry on with it yourself.');
    await looksAgain(page);
    await page.reads('This request ran out. You can carry on with it yourself.');
    expect(await standing(claude)).toBe('expired');
    await page.go('Home');
    await page.reads('Total value');
    expect(page.words()).not.toContain('Claude asks');
  });

  it('is over once its sheet has been cancelled', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays(TO_MUMMY);
    await toSheet(page);
    await page.press('Cancel');
    await page.reads('Cancelled.');
    await page.until(() => person.wire.asking === 0);
    expect(await standing(claude)).toBe('cancelled');
    expect(person.session.asked).toBe(0);
  });

  it('is no longer its payment once the person changes the amount', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await homeSays(TO_MUMMY);
    await review(page);
    await page.type('Amount', '6');
    await page.reads('You changed this, so it is your own now.');
    await page.press('Check the transaction');
    await sends.sheet(page);
    await page.press(sends.APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(6_000_000n);
    expect(await standing(claude)).toBe('waiting');
  });
});

describe('several requests at once', () => {
  const TO_RAVI = 'Claude asks: send 3 USDC to Ravi';

  it('are each answered by their own buttons, the newest first', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    await asksToPay(claude, 'Ravi', { amount: { value: '3', unit: 'token' } });
    const page = await homeSays(TO_MUMMY);
    const words = page.words();
    expect(words.indexOf(TO_RAVI)).toBeLessThan(words.indexOf(TO_MUMMY));
    await answer(page, 'No thanks', TO_RAVI);
    await page.until(() => !page.words().includes(TO_RAVI) && person.wire.asking === 0);
    expect(page.words()).toContain(TO_MUMMY);
    const { fields } = await claude.uses('get_approval_status');
    expect(fields.requests).toMatchObject([{ status: 'declined' }, { status: 'waiting' }]);
  });

  it('do not take the place of one the person has started to change', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    await asksToPay(claude, 'Ravi', { amount: { value: '3', unit: 'token' } });
    const page = await homeSays(TO_MUMMY);
    await review(page);
    await page.type('Amount', '7');
    await page.go('Home');
    await page.reads(TO_RAVI);
    await answer(page, 'Review', TO_RAVI);
    await page.reads('You were already typing a payment. Replace it with this one?');
    await page.press('Keep mine');
    await page.go('Send');
    expect(await sends.form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '7' });
    await page.go('Home');
    await page.reads(TO_RAVI);
    await answer(page, 'Review', TO_RAVI);
    await page.press('Replace it');
    await page.reads(NOTE);
    expect(await sends.form(page)).toEqual({ to: 'Ravi', token: 'USDC', amount: '3' });
  });

  it('never use up what the person needs to look at them', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const calls = Array.from({ length: 50 }, () => claude.uses('get_approval_status'));
    const answers = (await Promise.all(calls)).map(({ status }) => status);
    expect(new Set(answers)).toEqual(new Set([200, 429]));
    expect(new Set(person.wire.tooOften)).toEqual(new Set(['POST /mcp']));
    person.wire.tooOften = [];
    const page = await homeSays(TO_MUMMY);
    await toSheet(page);
    expect(page.words()).not.toContain("Couldn't");
  });

  it('stop at three, so Home is not flooded', async () => {
    for (let each = 0; each < 3; each += 1) await asksToPay(claude, 'Mummy', FIVE);
    const fourth = await asksToPay(claude, 'Mummy', FIVE);
    expect(fourth).toMatchObject({
      refused: true,
      words:
        'Nothing was asked for. VoxSol allows three requests waiting at once, and ten in an hour.',
    });
  });
});

describe('a request the phone will not show as a payment', () => {
  const REFUSED = 'This asks to pay someone who is not in your address book.';

  it('is one whose name or address the server swapped', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    for (const swapped of [{ contactAddress: person.ravi }, { contactName: 'Ravi' }]) {
      person.wire.lie = (asked, said): Said => {
        if (asked !== 'GET /api/agent') return said;
        const requests = said.requests as readonly Said[];
        return { ...said, requests: requests.map((request) => ({ ...request, ...swapped })) };
      };
      const page = await homeSays(REFUSED);
      expect(page.buttons()).toContain(`No thanks ${REFUSED}`);
      expect(page.buttons().filter((name) => name.startsWith('Review'))).toEqual([]);
      expect(page.words()).not.toContain('Claude asks: send');
      await page.leave();
    }
  });

  it('is one to a contact removed since', async () => {
    await asksToPay(claude, 'Didi', FIVE);
    await person.contacts('remove', 'Didi', person.didi);
    const page = await homeSays(REFUSED);
    expect(page.buttons().filter((name) => name.startsWith('Review'))).toEqual([]);
    await answer(page, 'No thanks', REFUSED);
    await page.until(() => !page.words().includes(REFUSED));
  });
});

describe('one request on two devices', () => {
  const ANSWERED = 'This request was already answered. Paying it again would pay twice.';

  /** A laptop that asked what is waiting a moment before the phone answered it. */
  async function laptopBehind(work: () => Promise<void>): Promise<Page> {
    const inbox: { seen: Said | null } = { seen: null };
    person.wire.lie = (asked, said) => {
      if (asked === 'GET /api/agent') inbox.seen ??= said;
      return said;
    };
    await work();
    newDevice();
    person.wire.lie = (asked, said) =>
      asked === 'GET /api/agent' && inbox.seen !== null ? inbox.seen : said;
    return homeSays(TO_MUMMY);
  }

  it('is paid once, and the other device says why it will not', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const laptop = await laptopBehind(async () => {
      const phone = await homeSays(TO_MUMMY);
      await toSheet(phone);
      await phone.press(sends.APPROVE);
      await phone.reads('Sent, and final.');
      await phone.leave();
    });
    await review(laptop);
    await laptop.press('Check the transaction');
    await laptop.reads(ANSWERED);
    expect(laptop.words()).not.toContain('Check before you approve');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(5_000_000n);
    expect(person.session.asked).toBe(1);
  });

  it('can be called off from the other device while the first has it on its sheet', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const laptop = await laptopBehind(async () => {
      const phone = await homeSays(TO_MUMMY);
      await toSheet(phone);
      person.wire.loses = () => 'question';
      await phone.leave();
      person.wire.loses = null;
    });
    await answer(laptop, 'Review', TO_MUMMY);
    await laptop.reads("A send of 5 USDC is waiting that wasn't started on this device");
    expect(laptop.buttons()).not.toContain('Check the transaction');
    expect(await standing(claude)).toBe('being approved');
    await laptop.press('Cancel it');
    await laptop.until(() => laptop.buttons().includes('Check the transaction'));
    expect(await standing(claude)).toBe('cancelled');
    expect(person.session.asked).toBe(0);
  });
});
