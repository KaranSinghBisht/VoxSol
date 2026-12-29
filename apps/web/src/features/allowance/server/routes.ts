import 'server-only';
import { getBase64Decoder } from '@solana/kit';
import {
  createJupiterClient,
  JupiterError,
  systemClock,
  type Build,
  type BuildInstruction,
} from '@voxsol/solana/jupiter';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import type { EnvSource } from '@/features/auth/public-env';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import { sharedJupiterLimiter } from '@/features/swap/server/live-deps';
import type { ServerLog } from '@/observability/server-log';
import { answerOk, refuse, type JsonBody, type RouteAnswer } from '@/server/route-answers';
import type { ScreenAddresses } from '@/server/route-screening';
import { screenWithStoredList } from '@/server/route-screening';
import { writeRoute, type UserRoute } from '@/server/user-route';
import type { ServerRpcOptions } from '@/features/chain/server/server-rpc';
import { routeAsk } from '../spend/route-ask';
import { AnsweredRequest, ClaimRequest, RouteRequest, ScreenRequest } from '../spend/route-schema';
import { runClaim, solPair } from './claim-decide';
import { provePaidAsk } from './landed-read';

/** Codes these routes answer with, besides the kit's. */
export const ALLOWANCE_ERRORS = {
  ...KIT_ERRORS,
  /** Jupiter gave no route, or the key is not usable. The message is not logged. */
  quote_unavailable: 503,
  /** Not this user's pending, unlinked ask. */
  request_gone: 409,
  /** The signature is not yet proven on the finalized chain. The claim stays. */
  request_unproven: 409,
  /** The operator has paused asks, so this one cannot be claimed. */
  request_paused: 409,
} as const;

type AllowanceError = keyof typeof ALLOWANCE_ERRORS;

type AllowanceCall<Input> = Parameters<
  NonNullable<Parameters<typeof writeRoute<Input, undefined, AllowanceError>>[0]['handle']>
>[0];

function wireIx(ix: BuildInstruction) {
  return {
    programAddress: ix.programAddress,
    accounts: ix.accounts.map((account) => ({
      address: account.address,
      isSigner: account.isSigner,
      isWritable: account.isWritable,
    })),
    data: getBase64Decoder().decode(ix.data),
  };
}

/** The route the browser assembles. Jupiter's blockhash is not included. */
function published(build: Build): JsonBody {
  const { instructions } = build;
  return {
    inputMint: build.input.mint,
    outputMint: build.output.mint,
    inAmount: build.input.amount.toString(),
    outAmount: build.output.quoted.toString(),
    minimum: build.output.minimum.toString(),
    venues: [...build.venues],
    setup: instructions.setup.map(wireIx),
    swap: wireIx(instructions.swap),
    cleanup: instructions.cleanup === null ? null : wireIx(instructions.cleanup),
    other: instructions.other.map(wireIx),
    tables: build.addressLookupTables,
  };
}

function jupiterKey(env: EnvSource, log: ServerLog): string | null {
  const keys = readPortfolioKeys(env);
  const key = keys.ok ? keys.keys.jupiter : null;
  if (key !== null) return key;
  reportConfigProblem(log, 'allowance.jupiter_key_unusable', { jupiter: keys.jupiter });
  return null;
}

async function built(env: EnvSource, call: AllowanceCall<z.output<typeof RouteRequest>>) {
  const key = jupiterKey(env, call.log);
  if (key === null) return refuse('quote_unavailable');
  try {
    const client = createJupiterClient({
      transport: fetch,
      apiKey: key,
      clock: systemClock,
      limiter: sharedJupiterLimiter(),
    });
    return await client.build(routeAsk(call.input));
  } catch (error) {
    if (!(error instanceof JupiterError)) throw error;
    call.log('allowance.route', { code: 'quote_unavailable' });
    return refuse('quote_unavailable');
  }
}

/** POST /api/allowance/route. Stores nothing. A fee, a payer, or a tip is a 400. */
export function allowanceRoute(env: EnvSource = process.env): UserRoute {
  return writeRoute<z.output<typeof RouteRequest>, undefined, AllowanceError>({
    name: 'allowance.route',
    routePath: '/api/allowance/route/route',
    errors: ALLOWANCE_ERRORS,
    onboarding: 'required',
    input: RouteRequest,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const result = await built(env, call);
      return 'ok' in result ? result : answerOk(published(result));
    },
  });
}

/**
 * POST /api/allowance/screen. One address, the stored sanctions list.
 * Listed and cannot_say are answers, not refusals: the sheet keeps Approve off.
 */
export function allowanceScreen(screen: ScreenAddresses = screenWithStoredList): UserRoute {
  return writeRoute<z.output<typeof ScreenRequest>, undefined, AllowanceError>({
    name: 'allowance.screen',
    routePath: '/api/allowance/screen/route',
    errors: ALLOWANCE_ERRORS,
    onboarding: 'required',
    input: ScreenRequest,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const verdict = await screen([call.input.address]);
      return answerOk({ outcome: verdict.outcome });
    },
  });
}

function rpcOptions(env: EnvSource, signal: AbortSignal): ServerRpcOptions | null {
  const keys = readPortfolioKeys(env);
  return keys.ok ? { apiKey: keys.keys.helius, signal } : null;
}

/**
 * POST /api/allowance/answered. Marks the ask only after the finalized
 * transaction matches it. The signed transaction is not in the body.
 */
export function allowanceAnswered(env: EnvSource = process.env): UserRoute {
  return writeRoute<z.output<typeof AnsweredRequest>, undefined, AllowanceError>({
    name: 'allowance.answered',
    routePath: '/api/allowance/answered/route',
    errors: ALLOWANCE_ERRORS,
    onboarding: 'required',
    input: AnsweredRequest,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const result = await provePaidAsk(
        call.db,
        call.user.id,
        call.input.signature,
        rpcOptions(env, call.signal),
      );
      if (result === 'unproven') {
        call.log('allowance.answered', { code: 'request_unproven' });
        return refuse('request_unproven');
      }
      return answerOk({ outcome: result });
    },
  });
}

type ClaimCall = Pick<
  AllowanceCall<z.output<typeof ClaimRequest>>,
  'db' | 'user' | 'input' | 'signal' | 'log'
>;

/**
 * The claim route's work. The request's signal goes to runClaim, so a
 * request that has ended reads no more and writes no claim.
 */
export async function answerClaim(
  call: ClaimCall,
  env: EnvSource,
  decide = runClaim,
): Promise<RouteAnswer<AllowanceError>> {
  const result = await decide(
    call.db,
    call.user.id,
    env,
    {
      requestId: call.input.requestId,
      signature: call.input.signature,
      baseUnits: call.input.baseUnits,
      sol: solPair(call.input.sol),
    },
    undefined,
    undefined,
    undefined,
    call.signal,
  );
  if (result === 'claimed' || result === 'already') return answerOk({ outcome: result });
  call.log('allowance.claim', { code: result });
  return refuse(result);
}

/** POST /api/allowance/claim. Stores the signature and the base units before broadcast. */
export function allowanceClaim(env: EnvSource = process.env): UserRoute {
  return writeRoute<z.output<typeof ClaimRequest>, undefined, AllowanceError>({
    name: 'allowance.claim',
    routePath: '/api/allowance/claim/route',
    errors: ALLOWANCE_ERRORS,
    onboarding: 'required',
    input: ClaimRequest,
    screening: 'none',
    idempotency: 'none',
    handle: (call) => answerClaim(call, env),
  });
}
