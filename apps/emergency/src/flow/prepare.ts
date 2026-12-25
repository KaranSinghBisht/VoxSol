import type { Address } from '@solana/kit';
import type { PlannedTransaction } from '@voxsol/allowance';
import { associatedTokenAddress } from '@voxsol/solana/observe';
import { TOKEN_ACCOUNT_BYTES } from '../budget';
import type { Chain } from '../chain/client';
import { configUnchanged } from '../check/config';
import { guardTransaction, type ExitOperation } from '../check/guard';
import { judgeHome, judgeStop } from '../check/judge';
import { fail, pass, type Check } from '../codes';
import type { HomeWords, StopWords } from '../copy/types';
import { claimerIsOther, planEmergencyHome, planEmergencyStop, rolesRemain } from '../plan/exit';
import { HOLDINGS } from '../tokens';
import { genesisDecision } from '../trust/genesis';
import { compilePlanned, type Compiled } from '../tx/compile';
import { runSimulateExact, type Simulated } from '../tx/simulate';
import type { AllowanceRow } from './find';
import { homePreview, stopPreview } from './preview';

export interface PrepareContext {
  readonly chain: Chain;
  readonly second: Chain | null;
  readonly node: string;
  /** The chosen node by itself. `node` also names PublicNode when it was asked. */
  readonly origin: string;
  readonly now: number;
}

interface ReadyBase {
  readonly compiled: Compiled;
  readonly config: Address;
  readonly chain: Chain;
  readonly second: Chain | null;
  readonly node: string;
  /** The chosen node by itself. `node` also names PublicNode when it was asked. */
  readonly origin: string;
  readonly preparedAt: number;
}

export interface ReadyStop extends ReadyBase {
  readonly operation: 'stop';
  readonly words: StopWords;
}

export interface ReadyHome extends ReadyBase {
  readonly operation: 'home';
  readonly words: HomeWords;
}

async function tokenAccounts(session: Address): Promise<Address[]> {
  return Promise.all(HOLDINGS.map((token) => associatedTokenAddress(session, token.mint)));
}

function sameConfig(row: AllowanceRow, exact: Simulated): Check<Simulated> {
  const fresh = configUnchanged(row.data, exact.configBefore);
  if (!fresh.ok) return fresh;
  return pass(exact);
}

function readyBase(compiled: Compiled, row: AllowanceRow, context: PrepareContext): ReadyBase {
  return {
    compiled,
    config: row.config,
    chain: context.chain,
    second: context.second,
    node: context.node,
    origin: context.origin,
    preparedAt: context.now,
  };
}

async function simulated(
  planned: PlannedTransaction,
  session: Address,
  config: Address,
  chain: Chain,
  operation: ExitOperation,
): Promise<Check<{ readonly compiled: Compiled; readonly exact: Simulated }>> {
  const network = genesisDecision(await chain.genesis());
  if (!network.ok) return network;
  const lifetime = await chain.latestBlockhash();
  if (lifetime === null) return fail('chain_unavailable');
  const compiled = await compilePlanned(planned, lifetime);
  if (!compiled.ok) return compiled;
  const budget = await guardTransaction(compiled.value.decoded, session, config, operation);
  if (!budget.ok) return budget;
  const exact = await runSimulateExact(chain.observe, {
    transaction: compiled.value.decoded,
    computeBudget: budget.value,
    wallet: session,
    userTokenAccounts: await tokenAccounts(session),
    config,
  });
  if (!exact.ok) return exact;
  return pass({ compiled: compiled.value, exact: exact.value });
}

/** Plans a stop, simulates it, and refuses unless the roles and the fee are the whole effect. */
export async function prepareStop(
  row: AllowanceRow,
  session: Address,
  context: PrepareContext,
): Promise<Check<ReadyStop>> {
  const request = {
    config: row.config,
    session,
    roleIds: row.roleIds,
    rentClaimer: row.rentClaimer,
  };
  const planned = planEmergencyStop(request);
  if (!planned.ok) return fail(planned.refusal.code);
  const ran = await simulated(planned.value, session, row.config, context.chain, 'stop');
  if (!ran.ok) return ran;
  const fresh = sameConfig(row, ran.value.exact);
  if (!fresh.ok) return fresh;
  const removed = planned.value.effects.flatMap((effect) =>
    effect.kind === 'remove_role' ? [effect.roleId] : [],
  );
  const judged = await judgeStop({
    tx: ran.value.compiled.decoded,
    session,
    config: row.config,
    configBefore: fresh.value.configBefore,
    configAfter: fresh.value.configAfter,
    removed,
    observed: fresh.value.observed,
  });
  if (!judged.ok) return judged;
  return pass({
    ...readyBase(ran.value.compiled, row, context),
    operation: 'stop',
    words: stopPreview(removed, judged.value.kept, rolesRemain(request), judged.value.fee),
  });
}

function homePlan(
  row: AllowanceRow,
  session: Address,
  balances: NonNullable<AllowanceRow['balances']>,
) {
  return planEmergencyHome({
    config: row.config,
    session,
    rentClaimer: row.rentClaimer,
    tokens: balances.tokens.map((token) => ({
      mint: token.mint,
      decimals: token.decimals,
      amount: token.amount,
    })),
    unwrapSol: balances.wrappedSol !== null,
    closeTokenAccounts: true,
    walletLamports: balances.walletLamports,
    rentExemptMinimum: balances.rentExemptMinimum,
  });
}

/** Plans a move home and refuses unless the money comes only to this wallet. */
export async function prepareHome(
  row: AllowanceRow,
  session: Address,
  context: PrepareContext,
): Promise<Check<ReadyHome>> {
  if (row.balances === null) return fail('unavailable');
  const tokenRent = await context.chain.rent(TOKEN_ACCOUNT_BYTES);
  if (tokenRent === null) return fail('chain_unavailable');
  const blocked = claimerIsOther(row.rentClaimer, session);
  const planned = await homePlan(row, session, row.balances);
  if (!planned.ok) return fail(planned.refusal.code);
  const ran = await simulated(planned.value, session, row.config, context.chain, 'home');
  if (!ran.ok) return ran;
  const fresh = sameConfig(row, ran.value.exact);
  if (!fresh.ok) return fresh;
  const judged = await judgeHome({
    tx: ran.value.compiled.decoded,
    session,
    config: row.config,
    configBefore: fresh.value.configBefore,
    configAfter: fresh.value.configAfter,
    effects: planned.value.effects,
    observed: fresh.value.observed,
    rentExemptMinimum: row.balances.rentExemptMinimum,
    tokenRent,
    before: fresh.value.before,
  });
  if (!judged.ok) return judged;
  return pass({
    ...readyBase(ran.value.compiled, row, context),
    operation: 'home',
    words: homePreview(
      planned.value.effects,
      judged.value.fee,
      fresh.value.before,
      tokenRent,
      blocked,
    ),
  });
}
