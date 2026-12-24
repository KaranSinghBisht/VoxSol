import type { TokenSymbol } from '@voxsol/intents/tokens';
import { openApp } from '@/testing/whole-app';
import type { Page, PageOptions } from '@/testing/open-page';

export const APPROVE = 'Approve with your passkey';

export interface Payment {
  readonly to?: string;
  readonly token?: TokenSymbol;
  readonly amount: string;
  /** Rupees in place of the token. */
  readonly inRupees?: boolean;
}

/** Fills in the form Send opens on, and asks for the check. */
export async function check(page: Page, payment: Payment): Promise<void> {
  const { to = 'Mummy', token = 'USDC', amount, inRupees = false } = payment;
  await page.reads('Check the transaction');
  await page.choose('To', to);
  await page.choose('Token', token);
  await page.type('Amount', amount);
  if (inRupees) await page.choose('Amount in', 'Rupees (₹)');
  await page.press('Check the transaction');
}

/** Waits for the sheet that can be approved. */
export function sheet(page: Page): Promise<void> {
  return page.until(() => page.buttons().includes(APPROVE) && !page.button(APPROVE).off);
}

/** Opens VoxSol at Send. */
export async function openSend(options?: Pick<PageOptions, 'locale'>): Promise<Page> {
  const page = await openApp(options);
  await page.press(options?.locale === 'hi' ? 'भेजें' : 'Send');
  return page;
}

/** Opens VoxSol at Send and goes as far as the sheet. */
export async function toSheet(payment: Payment): Promise<Page> {
  const page = await openSend();
  await check(page, payment);
  await sheet(page);
  return page;
}

/** What the sheet says, from its title to its last button. */
export function sheetWords(page: Page): string {
  const words = page.words();
  return words.slice(words.indexOf('Check before you approve'));
}

/** What the form holds, as the person sees it, once their contacts have loaded. */
export async function form(page: Page) {
  await page.reads('Check the transaction');
  return { to: page.holds('To'), token: page.holds('Token'), amount: page.holds('Amount') };
}
