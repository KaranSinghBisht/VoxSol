// The front door: the wallet's own page as the server draws it for a visitor,
// then signing in, out and in again, as a person does it. The real page and
// routes and a real Postgres (testing/whole-app.tsx); Privy's own window is a
// stand-in that says what Privy says (testing/privy-session.ts).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import WalletPage from '@/app/[locale]/wallet/page';
import type { Page } from '@/testing/open-page';
import {
  GOOGLE,
  opened,
  ready,
  signInEnds,
  signsIn,
  type PrivySession,
} from '@/testing/privy-session';
import { openServedPage, type HeldVisit, type Visit } from '@/testing/served-page';
import {
  comesTo,
  deploy,
  member,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { fakeWaits } from '@/features/allowance/test/waits';
import { rememberSignedIn } from '../signed-in-flag';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
const visitor = vi.hoisted((): HeldVisit => ({ visit: {} }));
vi.mock('next/headers', async () => (await import('@/testing/served-page')).nextHeaders(visitor));
vi.mock('next/root-params', async () =>
  (await import('@/testing/served-page')).nextRootParams(visitor),
);
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', async () =>
  (await import('@/testing/privy-session')).privyUi(held),
);
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

let deployment: Deployment;
let person: Member;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
afterEach(() => vi.useRealTimers());
beforeEach(async () => {
  person = await member(held, deployment);
  // Nobody is signed in on this phone yet.
  held.privy = null;
});

const HINT = 'Invited? Sign in with Google, email or a passkey.';
const FAILED = "Sign-in didn't complete. Please try again.";
const UNREACHABLE = "Couldn't reach VoxSol. Please try again.";
const ENDED = 'Your session ended. Please sign in again.';

const visits = (visit: Visit = {}) =>
  openServedPage(visitor, WalletPage, { path: '/wallet', ...visit });

/** They tap "Sign in", and Privy's own window opens over the page. */
async function reachesPrivy(page: Page, button = 'Sign in'): Promise<void> {
  const before = opened(held).length;
  await page.press(button);
  await page.until(() => opened(held).length > before);
}

/** They get through Privy's window. */
function comesIn(page: Page, session: PrivySession = person.session): Promise<void> {
  return page.act(() => {
    signsIn(held, session);
  });
}

/** They come back to a phone they signed in on before. */
async function returns(visit: Visit = {}): Promise<Page> {
  rememberSignedIn(true);
  held.privy = person.session;
  const page = await visits(visit);
  await page.reads(person.main.address);
  return page;
}

describe('signing in', () => {
  it('says what VoxSol is, opens Privy once they tap, and then their wallet', async () => {
    const page = await visits();
    await page.reads(HINT);
    for (const said of [
      'Your wallet Sign in to see your money, send, swap and talk to VoxSol.',
      'Working today: your portfolio, receiving, sending, swapping, voice and the AI allowance.',
      'By signing in you agree to the Terms and have read the privacy notice',
    ]) {
      expect(page.words()).toContain(said);
    }
    expect(opened(held)).toEqual([]);
    expect(person.wire.asked).toEqual([]);
    await reachesPrivy(page);
    // The button they tapped has the keyboard, so Privy hands it back there.
    expect(page.focused()).toBe('Sign in');
    await comesIn(page);
    await page.reads(person.main.address);
    await page.reads('₹1,53,000');
    expect(page.words()).not.toContain(HINT);
    expect(opened(held)).toEqual(['sign in']);
  });

  it('goes straight to the wallet the next time, without ever offering "Sign in"', async () => {
    const first = await visits();
    await reachesPrivy(first);
    await comesIn(first);
    await first.reads(person.main.address);
    await first.leave();
    held.starting = 'waits';
    const page = await visits();
    expect(page.words()).toContain('Loading…');
    expect(page.buttons()).not.toContain('Sign in');
    await page.act(() => {
      ready(held);
    });
    await page.reads(person.main.address);
    expect(opened(held)).toEqual(['sign in']);
  });

  it('opens Privy by itself once it has started, for someone who tapped too soon', async () => {
    held.starting = 'waits';
    const page = await visits();
    await page.press('Sign in');
    await page.until(() => page.words().includes('Loading…'));
    expect(opened(held)).toEqual([]);
    await page.act(() => {
      ready(held);
    });
    await page.until(() => opened(held).length > 0);
    expect(opened(held)).toEqual(['sign in']);
  });

  it('says an account is not invited, and still says so once Privy is closed', async () => {
    const page = await visits();
    await reachesPrivy(page);
    await page.act(() => {
      signInEnds(held, 'allowlist_rejected');
      signInEnds(held, 'exited_auth_flow');
    });
    const refused = "This account isn't invited to the beta.";
    expect(page.words()).toContain(refused);
    expect(page.words()).not.toContain(FAILED);
    await reachesPrivy(page);
    expect(page.words()).not.toContain(refused);
    await comesIn(page);
    await page.reads(person.main.address);
  });

  it('says when it did not work, and nothing when they only closed the window', async () => {
    const page = await visits();
    await reachesPrivy(page);
    await page.act(() => {
      signInEnds(held, 'exited_auth_flow');
    });
    expect(page.words()).not.toContain(FAILED);
    await page.act(() => {
      signInEnds(held, 'unknown_auth_error');
    });
    expect(page.words()).toContain(FAILED);
    await reachesPrivy(page);
    expect(page.words()).not.toContain(FAILED);
  });

  it('offers a fresh start when Privy itself could not start', async () => {
    held.starting = 'failed';
    const reload = vi.fn();
    Object.assign(window, { location: { reload } });
    const page = await visits();
    await page.press('Sign in');
    await page.reads(UNREACHABLE);
    await page.press('Try again');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('says all of it in Hindi, and what to do on Privy’s English screen', async () => {
    const page = await visits({ locale: 'hi' });
    await page.reads('अगली स्क्रीन अंग्रेज़ी में होगी');
    await reachesPrivy(page, 'साइन इन करें');
    await comesIn(page);
    await page.reads(person.main.address);
    expect(page.words()).not.toMatch(/Sign (in|out)|Copy address/);
  });
});

describe('signing out', () => {
  it('leaves nothing of theirs on the page, and the keyboard on "Sign in"', async () => {
    const page = await returns();
    await page.reads('₹1,53,000');
    await page.press('Sign out');
    await page.reads(HINT);
    expect(page.focused()).toBe('Sign in');
    for (const theirs of [person.main.address, '₹', 'Mummy']) {
      expect(page.words()).not.toContain(theirs);
    }
    await page.leave();
    // The phone has forgotten them: the next visit starts at "Sign in".
    const next = await visits();
    expect(next.buttons()).toContain('Sign in');
    expect(opened(held)).toEqual([]);
  });

  it('says so when it failed, and they are still signed in', async () => {
    const page = await returns();
    person.session.before.signOut = () => Promise.reject(new Error('No network.'));
    await page.press('Sign out');
    await page.reads("Sign-out didn't complete. Please try again.");
    expect(page.words()).toContain(person.main.address);
    person.session.before.signOut = undefined;
    await page.press('Sign out');
    await page.reads(HINT);
  });
});

describe('a session VoxSol’s server no longer takes', () => {
  /** Privy still holds it in this browser. VoxSol's server says no. */
  const worn = (): PrivySession => ({ ...person.session, accessToken: 'worn-out' });

  it('asks them to sign in again, which opens Privy by itself, and then all is back', async () => {
    rememberSignedIn(true);
    held.privy = worn();
    const page = await visits();
    await page.reads(ENDED);
    expect(page.words()).not.toContain('₹');
    expect(page.focused()).toBe('Sign in again');
    await reachesPrivy(page, 'Sign in again');
    expect(page.words()).toContain(HINT);
    await comesIn(page);
    await page.reads('₹1,53,000');
    expect(page.words()).not.toContain(ENDED);
    expect(opened(held)).toEqual(['sign in']);
  });

  it('ends on any call, not only the first, and hides what the page had', async () => {
    const page = await returns();
    await page.reads('₹1,53,000');
    await page.act(() => {
      signsIn(held, worn());
    });
    await page.press('Refresh');
    await page.reads(ENDED);
    expect(page.words()).not.toContain('₹1,53,000');
    expect(page.buttons()).not.toContain('Send');
  });

  it('says so when the old session would not end', async () => {
    rememberSignedIn(true);
    held.privy = worn();
    held.privy.before.signOut = () => Promise.reject(new Error('No network.'));
    const page = await visits();
    await page.reads(ENDED);
    await page.press('Sign in again');
    await page.reads(FAILED);
    expect(opened(held)).toEqual([]);
    held.privy.before.signOut = undefined;
    await reachesPrivy(page, 'Sign in again');
    expect(page.words()).not.toContain(FAILED);
  });

  it('asks again when VoxSol could not be reached, and shows the wallet meanwhile', async () => {
    person.wire.loses = (asked) => (asked === 'GET /api/me' ? 'question' : null);
    const page = await returns();
    await page.reads(UNREACHABLE);
    expect(page.words()).toContain(person.main.address);
    person.wire.loses = null;
    await page.press('Try again');
    await page.until(() => !page.words().includes(UNREACHABLE));
    expect(page.words()).not.toContain(ENDED);
  });
});

describe('a wallet Privy has not made yet', () => {
  /** Signed in, with no wallet to show. */
  async function without(accounts?: PrivySession['accounts']): Promise<Page> {
    rememberSignedIn(true);
    held.privy = { ...person.session, hasWallet: false, accounts };
    return visits();
  }

  const SLOW = 'Your wallet is taking longer than usual.';

  it('waits for it, then says it is slow and looks again when asked', async () => {
    fakeWaits();
    const page = await without();
    await comesTo(person, page, 'Creating your wallet…');
    expect(page.words()).not.toContain(SLOW);
    expect(page.buttons()).not.toContain('Send');
    await comesTo(person, page, SLOW);
    await page.press('Check again');
    expect(page.words()).toContain(SLOW);
    Object.assign(held.privy ?? {}, {
      onLook: () => Object.assign(held.privy ?? {}, { hasWallet: true }),
    });
    await page.press('Check again');
    await comesTo(person, page, person.main.address);
    expect(page.words()).not.toContain(SLOW);
  });

  it('makes one when asked, and says when that failed', async () => {
    fakeWaits();
    const page = await without();
    await comesTo(person, page, SLOW);
    const before = held.privy?.before ?? {};
    before.makeWallet = () => Promise.reject(new Error('No network.'));
    await page.press('Create my Solana wallet');
    await comesTo(person, page, "The wallet couldn't be created. Please try again.");
    before.makeWallet = undefined;
    await page.press('Create my Solana wallet');
    await comesTo(person, page, person.main.address);
  });

  it('offers to make one to someone whose only Solana wallet is not VoxSol’s to use', async () => {
    const theirs = { type: 'wallet', walletClientType: 'phantom', chainType: 'solana' };
    const page = await without([GOOGLE, { ...theirs, address: person.ravi }]);
    await page.reads("We couldn't find a wallet VoxSol can use.");
    expect(page.buttons()).not.toContain('Check again');
    expect(page.words()).not.toContain(person.ravi);
    await page.press('Create my Solana wallet');
    await page.reads(person.main.address);
  });
});

describe('where Google will not sign them in', () => {
  const INSTAGRAM = {
    android:
      'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0 Android',
    ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0.0',
  };
  const WHY = "Google can't sign you in inside this app's browser.";
  const inside = (phone: keyof typeof INSTAGRAM) => ({
    headers: { 'user-agent': INSTAGRAM[phone] },
  });

  it('offers Chrome, or the link to copy, on Android', async () => {
    const written: string[] = [];
    const page = await visits(inside('android'));
    await page.reads(WHY);
    expect(page.buttons()).not.toContain('Sign in');
    expect(page.button('Open in Chrome').leads).toBe(
      'intent://voxsol.app/en/wallet#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fvoxsol.app%2Fen%2Fwallet;end',
    );
    await page.press('Copy link');
    await page.reads("Couldn't copy. Copy the link from the address bar yourself.");
    Object.assign(navigator, {
      clipboard: { writeText: (text: string) => Promise.resolve(written.push(text)) },
    });
    await page.press('Copy link');
    await page.reads('Link copied');
    expect(written).toEqual(['https://voxsol.app/en/wallet']);
    expect(page.words()).not.toContain("Couldn't copy.");
  });

  it('says how to reach Safari on an iPhone, and lets them go on here if it is wrong', async () => {
    const page = await visits(inside('ios'));
    await page.reads('tap Open in Safari');
    expect(page.buttons()).not.toContain('Open in Chrome');
    await page.press('Continue anyway');
    await reachesPrivy(page);
    await comesIn(page);
    await page.reads(person.main.address);
  });

  it('says nothing of it to someone already signed in, and again once they sign out', async () => {
    const page = await returns(inside('ios'));
    expect(page.words()).not.toContain(WHY);
    await page.press('Sign out');
    await page.reads(WHY);
  });
});

describe('where VoxSol is not served', () => {
  const FROM = { headers: { 'x-vercel-ip-country': 'KP' } };
  const NOT_SERVED = "VoxSol isn't available in your region.";

  it('offers no "Sign in" there', async () => {
    const page = await visits(FROM);
    await page.reads(NOT_SERVED);
    expect(page.buttons()).not.toContain('Sign in');
  });

  it('never keeps someone from money they already have there', async () => {
    const page = await returns(FROM);
    await page.reads('₹1,53,000');
    expect(page.words()).not.toContain(NOT_SERVED);
    await page.press('Sign out');
    await page.reads(NOT_SERVED);
  });
});
