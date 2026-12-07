import { PlanRequest, PlanResponse } from '../contract';
import { planSend } from '../server/plan';
import { signWire } from './chain-fixtures';
import { sendIntent, type World } from './server-world';

/** Plans the world's send of 0.05 SOL (or `value` of `token`) and returns the response. */
export async function planned(world: World, value = '0.05', token: 'SOL' | 'USDC' = 'SOL') {
  const input = PlanRequest.parse(sendIntent(world, { value, unit: 'token' }, token));
  const result = await planSend(world.user, input, world.deps);
  if (!result.ok) throw new Error(`plan refused: ${result.body.error}`);
  return PlanResponse.parse(result.value);
}

/** The planned transaction, signed by the world's wallet. */
export async function plannedAndSigned(world: World) {
  const plan = await planned(world);
  return { plan, signed: await signWire(plan.transaction, world.wallet) };
}
