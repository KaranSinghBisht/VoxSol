import 'server-only';
import { TOKENS } from '@voxsol/intents/tokens';
import type { z } from 'zod';
import { finalizedHeightOn } from '@/features/chain/server/finalized-height';
import { tokenWarnings } from '@/features/token-policy/warnings';
import { rupeesText } from '@/features/send/amount';
import { simulationAudit } from '@/features/send/server/records';
import { promisedMinimum, SWAP_FEE_CEILING } from '../bounds';
import type { PlanRequest, PlanResponseJson } from '../contract';
import { buildSwapPreview } from '../swap-preview';
import type { CheckedOrder } from './check';
import { checkedOrder } from './checked-order';
import type { PlanAnswer, SwapDraft, SwapServerDeps, SwapUser } from './deps';
import { stillInFlight } from './open-swaps';
import type { SwapSpec } from './order';
import { checkFunds, screenWallet, valueSwap, walletFor, type ValuedSwap } from './plan-steps';
import { swapRebuildJson } from './records';
import { answer, guarded, refuse, type SwapResult } from './result';

export type PlanInput = z.output<typeof PlanRequest>;

function draftOf(
  input: PlanInput,
  valued: ValuedSwap,
  checked: CheckedOrder,
  finalizedHeight: bigint | null,
): SwapDraft | null {
  const { facts, observed, issued, order } = checked;
  const promised = promisedMinimum(input.intent, issued.minOutput);
  const preview = buildSwapPreview(
    observed,
    { to: input.intent.to, minimum: promised, routingFee: facts.routingFee },
    valued.prices,
    input.language,
  );
  if (preview === null) return null;
  return {
    requestId: input.requestId,
    finalizedHeight,
    proposal: {
      source: 'app',
      intent: input.intent,
      language: input.language,
      previewText: preview.text,
      previewSpeech: preview.speech,
      bounds: {
        kind: 'swap',
        inputMint: TOKENS[input.intent.from].mint,
        inputAmount: valued.amount.toString(),
        outputMint: TOKENS[input.intent.to].mint,
        minOutputAmount: promised.toString(),
        maxFeeLamports: SWAP_FEE_CEILING.toString(),
      },
      unsignedTransaction: order.transaction,
      rebuild: swapRebuildJson(valued.prices),
    },
    intent: { source: 'app', intent: input.intent },
    simulation: simulationAudit(observed, issued.messageHash),
    issued,
  };
}

function responseOf(valued: ValuedSwap, checked: CheckedOrder): PlanAnswer {
  return (id, expiresAt) => ({
    proposalId: id,
    transaction: checked.order.transaction,
    lastValidBlockHeight: checked.issued.lastValidBlockHeight.toString(),
    expiresAt: expiresAt.toISOString(),
    facts: checked.facts,
    valuation: {
      currency: 'INR',
      value: rupeesText(valued.paise),
      inrPerUsd: valued.inrPerUsd,
      usdPrices: valued.prices.usdPrices,
      pricedAt: new Date(valued.pricedAt).toISOString(),
    },
    warnings: tokenWarnings(checked.facts.to).map((warning) => warning.key),
  });
}

/** Everything before the quote: the wallet, one action at a time, screening, the cap and funds. */
async function before(
  user: SwapUser,
  input: PlanInput,
  deps: SwapServerDeps,
): Promise<
  | { ok: true; spec: SwapSpec; valued: ValuedSwap; height: bigint | null }
  | { ok: false; result: SwapResult<never> }
> {
  const owner = walletFor(user, input.wallet);
  if (!owner.ok) return { ok: false, result: refuse(owner.error) };
  const height = await finalizedHeightOn(deps.chain, deps.log, 'swap_plan');
  if (await stillInFlight(deps, { id: user.id, wallet: owner.wallet }, height)) {
    return { ok: false, result: refuse('action_in_flight') };
  }
  const screened = await screenWallet(deps, owner.wallet);
  if (screened !== null) return { ok: false, result: refuse(screened) };
  const { from, to } = input.intent;
  const valued = await valueSwap(deps, from, input.intent.amount);
  if (!valued.ok) return { ok: false, result: { ok: false, body: valued.body } };
  const spec = { wallet: owner.wallet, from, to, amount: valued.value.amount };
  const funds = await checkFunds(deps, owner.wallet, from, spec.amount);
  if (funds !== null) return { ok: false, result: { ok: false, body: funds } };
  return { ok: true, spec, valued: valued.value, height };
}

async function plan(
  user: SwapUser,
  input: PlanInput,
  deps: SwapServerDeps,
): Promise<SwapResult<PlanResponseJson>> {
  const ready = await before(user, input, deps);
  if (!ready.ok) return ready.result;
  const { spec, valued } = ready;
  const checked = await checkedOrder(deps, spec);
  if (!checked.ok) return { ok: false, body: checked.body };
  const draft = draftOf(input, valued, checked.value, ready.height);
  if (draft === null) return refuse('check_refused');
  const saved = await deps.store.saveProposal(user.id, draft, responseOf(valued, checked.value));
  return saved.ok ? answer(saved.response, 201) : refuse(saved.reason);
}

/**
 * POST /api/swaps: quotes and plans a swap from the user's main wallet, in
 * the order PLAN.md section 3 asks for: the user is onboarded and posted
 * their own wallet; no send or swap of theirs is on its way (one action in
 * flight per user); their wallet is screened; the input is valued and held
 * to the beta cap; the wallet holds it and keeps the SOL reserve; Jupiter's
 * /order quotes it with the wallet as taker and no integrator fee, held to
 * the routers and payers VoxSol can follow and to the app's fee bound; the
 * server runs the browser's check on the transaction, and asks for another
 * order if this one fails for what Jupiter picked (checked-order.ts); and
 * the proposal, its audit entries and the issued transaction (with its
 * order's request ID and minimum) are stored together. No model is called
 * in this flow.
 */
export function planSwap(
  user: SwapUser,
  input: PlanInput,
  deps: SwapServerDeps,
): Promise<SwapResult<PlanResponseJson>> {
  return guarded(deps.log, 'plan', () => plan(user, input, deps));
}
