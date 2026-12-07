import 'server-only';
import { checkFunds, readSendAccounts } from './accounts';
import type { SendServerDeps } from './deps';
import { buildSend, simulateSend, type Issue, type SendSpec, type SimulatedSend } from './issue';
import { screenSend } from './screen-send';

/**
 * Builds, simulates and checks the transaction for `spec`: reads the
 * accounts, screens the owner the recipient's token account names on chain
 * when it isn't the recipient, builds on a fresh blockhash (which classifies
 * the recipient), checks the reserve, the fee and the balance with the
 * built fee, then simulates through the browser's own check.
 */
export async function prepareTransaction(
  deps: SendServerDeps,
  spec: SendSpec,
): Promise<Issue<SimulatedSend>> {
  const accounts = await readSendAccounts(deps.chain, spec.wallet, spec.recipient, spec.token);
  const owner = accounts.recipientTokenOwner;
  if (owner !== null && owner !== spec.recipient) {
    const screened = await screenSend(deps, spec.wallet, [owner]);
    if (screened !== null) return { ok: false, body: { error: screened } };
  }
  const built = await buildSend(deps.chain, spec, accounts.recipientAccount);
  if (!built.ok) return built;
  const funds = checkFunds(accounts, spec.token, spec.amount, built.value.built.networkFee);
  if (funds !== null) return { ok: false, body: funds };
  return simulateSend(deps.chain, spec, built.value, deps.log);
}
