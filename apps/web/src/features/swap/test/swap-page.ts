import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { Page, PageOptions } from '@/testing/open-page';
import { openApp } from '@/testing/whole-app';

export const APPROVE = 'Approve with your passkey';
export const CHECK = 'Check the swap';

export interface Trade {
  readonly from?: TokenSymbol;
  readonly to?: TokenSymbol;
  readonly amount: string;
  /** Rupees in place of the token. */
  readonly inRupees?: boolean;
}

/** Fills in the form Swap opens on, and asks for the check. */
export async function check(page: Page, trade: Trade): Promise<void> {
  const { from = 'USDC', to = 'SOL', amount, inRupees = false } = trade;
  await page.reads(CHECK);
  await page.choose('You give', from);
  await page.choose('You get', to);
  await page.type('Amount', amount);
  if (inRupees) await page.choose('Amount in', 'Rupees (₹)');
  await page.press(CHECK);
}

/** Waits for the sheet that can be approved. */
export function sheet(page: Page): Promise<void> {
  return page.until(() => page.buttons().includes(APPROVE) && !page.button(APPROVE).off);
}

/** Opens VoxSol at Swap. */
export async function openSwap(options?: Pick<PageOptions, 'locale'>): Promise<Page> {
  const page = await openApp(options);
  await page.press(options?.locale === 'hi' ? 'स्वैप' : 'Swap');
  return page;
}

/** Opens VoxSol at Swap and goes as far as the sheet. */
export async function toSheet(trade: Trade): Promise<Page> {
  const page = await openSwap();
  await check(page, trade);
  await sheet(page);
  return page;
}

/** What the sheet says, from its title to its last button. */
export function sheetWords(page: Page): string {
  const words = page.words();
  return words.slice(words.indexOf('Check before you approve'));
}

/** What the form holds, as the person sees it. */
export async function form(page: Page) {
  await page.reads(CHECK);
  return { from: page.holds('You give'), to: page.holds('You get'), amount: page.holds('Amount') };
}
