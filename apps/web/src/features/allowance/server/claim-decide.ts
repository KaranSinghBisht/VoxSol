import 'server-only';
import { claimAllowanceSignature, readWaitingAsk, type Db, type WaitingAsk } from '@voxsol/db';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import type { EnvSource } from '@/features/auth/public-env';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import { unitsMatchClaim } from '../spend/claim-units';
import type { SolPricePair } from '../spend/sol-amount';
import { pairNearPyth, readServerSolUsd } from './claim-pyth';

export type ClaimAnswer = 'claimed' | 'already' | 'request_paused' | 'request_gone';

export interface ClaimInput {
  readonly requestId: string;
  readonly signature: string;
  readonly baseUnits: string;
  readonly sol: SolPricePair | null;
}

type ReadAsk = (db: Db, userId: string, requestId: string) => Promise<WaitingAsk | null>;
type WriteClaim = (
  db: Db,
  userId: string,
  requestId: string,
  signature: string,
  baseUnits: string,
) => Promise<'claimed' | 'already' | 'gone'>;

type ReadPyth = (env: EnvSource, signal?: AbortSignal) => Promise<SolUsdPrice | null>;

function solRupeeAsk(ask: WaitingAsk): boolean {
  const symbol = ask.kind === 'swap' ? ask.from : ask.token;
  return symbol === 'SOL' && ask.unit === 'inr';
}

/** A token or dollar ask skips Pyth. A SOL rupee ask must sit within 15% of the server's read. */
async function pythAllows(
  ask: WaitingAsk,
  sol: SolPricePair | null,
  env: EnvSource,
  readPyth: ReadPyth,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!solRupeeAsk(ask)) return true;
  if (sol === null) return false;
  const pyth = await readPyth(env, signal);
  if (signal?.aborted === true || pyth === null) return false;
  return pairNearPyth(sol, pyth);
}

/** The pair the browser pinned, or null when the ask is not priced in SOL rupees. */
export function solPair(
  raw: { readonly price: string; readonly conf: string; readonly portfolio: string } | undefined,
): SolPricePair | null {
  if (raw === undefined) return null;
  return { price: BigInt(raw.price), conf: BigInt(raw.conf), portfolio: BigInt(raw.portfolio) };
}

/**
 * Claims the ask when the operator has not paused and the base units sit in
 * the same band the screen used. A SOL rupee pair must also sit within 15%
 * of Pyth as the server reads it. A pause is `request_paused` before any read.
 * A missing ask, a pair the server cannot check, or units outside that band
 * is `request_gone`, and nothing is stored.
 */
export async function runClaim(
  db: Db,
  userId: string,
  env: EnvSource,
  input: ClaimInput,
  read: ReadAsk = readWaitingAsk,
  claim: WriteClaim = claimAllowanceSignature,
  readPyth: ReadPyth = readServerSolUsd,
  signal?: AbortSignal,
): Promise<ClaimAnswer> {
  if (aiPausedByApp(env)) return 'request_paused';
  const ask = await read(db, userId, input.requestId);
  if (ask === null || !unitsMatchClaim(ask, BigInt(input.baseUnits), input.sol)) {
    return 'request_gone';
  }
  if (!(await pythAllows(ask, input.sol, env, readPyth, signal))) return 'request_gone';
  // The browser has already counted an ended request as lost. Do not store it.
  if (signal?.aborted === true) return 'request_gone';
  const result = await claim(db, userId, input.requestId, input.signature, input.baseUnits);
  return result === 'gone' ? 'request_gone' : result;
}
