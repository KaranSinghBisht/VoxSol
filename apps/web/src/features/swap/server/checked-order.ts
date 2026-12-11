import 'server-only';
import { checkOrder, type CheckedOrder } from './check';
import type { SwapServerDeps } from './deps';
import { quoteSwap, type SwapSpec } from './order';
import type { Issue } from './result';

/** How many orders one plan or re-quote asks Jupiter for, at most. */
const ORDERS_ASKED = 2;

/**
 * An order for the spec that passed the server's check. Jupiter picks the
 * exchanges and the priority fee anew for every order, and now and then it
 * picks a fee over VoxSol's ceiling, or an exchange whose price moves before
 * the check. The next order is usually fine, so one more is asked for and
 * held to all the same rules.
 */
export async function checkedOrder(
  deps: SwapServerDeps,
  spec: SwapSpec,
): Promise<Issue<CheckedOrder>> {
  for (let asked = 1; ; asked += 1) {
    const order = await quoteSwap(deps, spec);
    if (!order.ok) return order;
    const checked = await checkOrder(deps, spec, order.value);
    if (checked.ok || !checked.another || asked === ORDERS_ASKED) return checked;
  }
}
