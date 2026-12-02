import { assertTicker } from './tickers';
import { assertPositive, nonNegative, type BalanceDiff, type TokenFlow } from './types';

/** Unlike Array.isArray, this guard keeps the element type instead of widening it to any. */
function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function assertFlow(flow: TokenFlow, label: string): void {
  assertTicker(flow.symbol);
  assertPositive(flow.amount, `${label}.amount`);
  if (flow.inr !== null) nonNegative(flow.inr, `${label}.inr`);
}

function assertFlows(flows: readonly TokenFlow[], label: string): void {
  if (!isArray(flows)) throw new TypeError(`${label} must be an array.`);
  for (const [index, flow] of flows.entries()) {
    assertFlow(flow, `${label}[${String(index)}]`);
  }
}

/** Throws a RangeError or TypeError on any value a preview could misstate. */
export function assertBalanceDiff(diff: BalanceDiff): void {
  assertFlows(diff.leaving, 'leaving');
  assertFlows(diff.arriving, 'arriving');
  nonNegative(diff.networkFeeInr, 'networkFeeInr');
  if (diff.routingFee !== undefined) assertFlow(diff.routingFee, 'routingFee');
}
