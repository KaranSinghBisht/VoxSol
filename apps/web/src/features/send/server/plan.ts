import 'server-only';
import { TOKENS } from '@voxsol/intents/tokens';
import type { z } from 'zod';
import { finalizedHeightOn } from '@/features/chain/server/finalized-height';
import { tokenWarnings } from '@/features/token-policy/warnings';
import { rupeesText } from '../amount';
import { SEND_FEE_CEILING } from '../ceilings';
import type { PlanRequest, PlanResponseJson } from '../contract';
import { buildSendPreview } from '../preview';
import { recipientTokenAccountOf } from './accounts';
import type { PlanAnswer, ProposalDraft, SendServerDeps, SendUser, ServerContact } from './deps';
import type { SimulatedSend } from './issue';
import { stillInFlight } from './open-sends';
import { prepareTransaction } from './prepare';
import { contactInBook, valueSend, walletFor, type ValuedSend } from './plan-steps';
import { rebuildJson, simulationAudit } from './records';
import { answer, guarded, refuse, type SendResult } from './result';
import { screenSend } from './screen-send';

/** POST /api/sends, as the route parsed it with PlanRequest. */
export type PlanInput = z.output<typeof PlanRequest>;

function draftOf(
  input: PlanInput,
  contact: ServerContact,
  valued: ValuedSend,
  simulated: SimulatedSend,
  deps: SendServerDeps,
  finalizedHeight: bigint | null,
): ProposalDraft | null {
  const { token } = input.intent;
  const preview = buildSendPreview(simulated.observed, contact, valued.prices, input.language);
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
        kind: 'send',
        inputMint: TOKENS[token].mint,
        inputAmount: valued.amount.toString(),
        contactId: contact.id,
        maxFeeLamports: SEND_FEE_CEILING.toString(),
      },
      unsignedTransaction: simulated.wire,
      rebuild: rebuildJson({ computeUnitPrice: deps.computeUnitPrice, prices: valued.prices }),
    },
    intent: { source: 'app', intent: input.intent },
    simulation: simulationAudit(simulated.observed, simulated.issued.messageHash),
    issued: simulated.issued,
  };
}

function responseOf(
  id: string,
  expiresAt: Date,
  valued: ValuedSend,
  simulated: SimulatedSend,
): PlanResponseJson {
  const { token } = simulated.facts;
  return {
    proposalId: id,
    transaction: simulated.wire,
    lastValidBlockHeight: simulated.lastValidBlockHeight.toString(),
    expiresAt: expiresAt.toISOString(),
    facts: simulated.facts,
    valuation: {
      currency: 'INR',
      value: rupeesText(valued.paise),
      inrPerUsd: valued.inrPerUsd,
      usdPrices: valued.prices.usdPrices,
      pricedAt: new Date(valued.pricedAt).toISOString(),
    },
    warnings: tokenWarnings(token).map((warning) => warning.key),
  };
}

async function save(
  deps: SendServerDeps,
  user: SendUser,
  draft: ProposalDraft,
  respond: PlanAnswer,
): Promise<SendResult<PlanResponseJson>> {
  const saved = await deps.store.saveProposal(user.id, draft, respond);
  if (saved.ok) return answer(saved.response, 201);
  return refuse(saved.reason === 'contact_gone' ? 'contact_changed' : saved.reason);
}

async function plan(
  user: SendUser,
  input: PlanInput,
  deps: SendServerDeps,
): Promise<SendResult<PlanResponseJson>> {
  const owner = walletFor(user, input.wallet);
  if (!owner.ok) return refuse(owner.error);
  const { wallet } = owner;
  if (await stillInFlight(deps, user)) return refuse('send_in_flight');
  const book = await deps.store.addressBook(user.id);
  const contact = contactInBook(book, input.bookChange, input.intent.contact);
  if (typeof contact === 'string') return refuse(contact);
  const { token } = input.intent;
  const theirs = await recipientTokenAccountOf(contact.address, token);
  const credited = theirs === null ? [contact.address] : [contact.address, theirs];
  const screened = await screenSend(deps, wallet, credited);
  if (screened !== null) return refuse(screened);
  const valued = await valueSend(deps, token, input.intent.amount);
  if (!valued.ok) return { ok: false, body: valued.body };
  const spec = { wallet, recipient: contact.address, token, amount: valued.value.amount };
  const simulated = await prepareTransaction(deps, {
    ...spec,
    computeUnitPrice: deps.computeUnitPrice,
  });
  if (!simulated.ok) return { ok: false, body: simulated.body };
  const height = await finalizedHeightOn(deps.chain, deps.log, 'send_plan');
  const draft = draftOf(input, contact, valued.value, simulated.value, deps, height);
  if (draft === null) return refuse('check_refused');
  return save(deps, user, draft, (id, expiresAt) =>
    responseOf(id, expiresAt, valued.value, simulated.value),
  );
}

/**
 * POST /api/sends: plans a send to one of the user's own contacts, in the
 * order PLAN.md section 3 asks for: the user is onboarded and posted their
 * own wallet; no send of theirs is submitted and still undecided by the
 * chain (one at a time on its way, so a reload mid-send can't start a
 * second one); the
 * contact is in the server's copy of the signed book at
 * the change the browser verified; the wallet, the recipient and the
 * token account it is paid into are screened; the amount is valued and
 * held to the beta cap; the accounts are read, the recipient classified,
 * the reserve, fee and balance checked; the unsigned transaction is built
 * on a fresh blockhash, simulated and checked; and the proposal (pending
 * for 10 minutes), its audit entries and the issued transaction are stored
 * together. No model is called anywhere in this flow.
 */
export function planSend(
  user: SendUser,
  input: PlanInput,
  deps: SendServerDeps,
): Promise<SendResult<PlanResponseJson>> {
  return guarded(deps.log, 'plan', () => plan(user, input, deps));
}
