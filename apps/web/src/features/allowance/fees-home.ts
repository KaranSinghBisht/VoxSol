import { isSignature } from '@solana/kit';
import { browserStorage } from '@/ui/browser-storage';

const KEY = 'voxsol.ai-fees-home';
/** Newest first. More stops than anyone makes, and never a list that only grows. */
const MOST = 20;

/**
 * The transactions in which this phone's AI key sent home what it had left
 * for network fees. On the chain such a transaction names no allowance, only
 * the key, and the key is deleted once it is empty: so the phone that sent
 * it keeps its signature, and Activity can say what that money is instead
 * of "an address not in your contacts". It names an entry and nothing else.
 */
export function feesHome(): readonly string[] {
  try {
    const kept: unknown = JSON.parse(browserStorage('localStorage')?.getItem(KEY) ?? '[]');
    if (!Array.isArray(kept)) return [];
    return kept.filter((each): each is string => typeof each === 'string' && isSignature(each));
  } catch {
    // Not what this file wrote. Activity then shows that money as it would any other.
    return [];
  }
}

export function noteFeesHome(signature: string): void {
  const others = feesHome().filter((each) => each !== signature);
  try {
    const kept = JSON.stringify([signature, ...others].slice(0, MOST));
    browserStorage('localStorage')?.setItem(KEY, kept);
  } catch {
    // A full or blocked storage loses the name of one entry in Activity, no money.
  }
}
