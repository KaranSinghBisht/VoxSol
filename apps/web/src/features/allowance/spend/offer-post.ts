import { getBase64Encoder, isAddress, type Address } from '@solana/kit';
import { getAccessToken } from '@privy-io/react-auth';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import {
  AnsweredBody,
  ClaimBody,
  RouteBody,
  ScreenBody,
  type RouteBody as RouteBodyType,
} from './route-schema';
import type { SolPricePair } from './sol-amount';
import { CLAIM_DEADLINE_MS } from '../gate/constants';
import type { RouteInstruction, TradeAsk } from '../gate/spend-types';

async function postJson<T>(
  path: string,
  body: unknown,
  read: (value: unknown) => ApiOutcome<T>,
  signal: AbortSignal,
): Promise<T | null> {
  const outcome = await callApi(
    { path, method: 'POST', body, signal, read },
    { getToken: getAccessToken },
  );
  return outcome.kind === 'ok' ? outcome.value : null;
}

export function fetchRoute(
  body: {
    readonly inputMint: string;
    readonly outputMint: string;
    readonly amount: string;
    readonly taker: string;
    readonly exclude?: readonly string[];
  },
  signal: AbortSignal,
): Promise<RouteBodyType | null> {
  const payload = {
    inputMint: body.inputMint,
    outputMint: body.outputMint,
    amount: body.amount,
    taker: body.taker,
    ...(body.exclude === undefined || body.exclude.length === 0 ? {} : { exclude: body.exclude }),
  };
  return postJson(
    '/api/allowance/route',
    payload,
    (value) => {
      const parsed = RouteBody.safeParse(value);
      return parsed.success ? ok(parsed.data) : unavailable();
    },
    signal,
  );
}

export async function fetchScreen(
  address: string,
  signal: AbortSignal,
): Promise<'clear' | 'listed' | 'cannot_say'> {
  const outcome = await postJson(
    '/api/allowance/screen',
    { address },
    (value) => {
      const parsed = ScreenBody.safeParse(value);
      return parsed.success ? ok(parsed.data.outcome) : unavailable();
    },
    signal,
  );
  if (outcome === 'clear' || outcome === 'listed' || outcome === 'cannot_say') return outcome;
  return 'cannot_say';
}

export type PaidOutcome = 'none' | 'marked' | 'already';

/** The chain check. Null means the proof was refused or the call did not answer. */
export function markPaid(signature: string, signal: AbortSignal): Promise<PaidOutcome | null> {
  return postJson(
    '/api/allowance/answered',
    { signature },
    (value) => {
      const parsed = AnsweredBody.safeParse(value);
      return parsed.success ? ok(parsed.data.outcome) : unavailable();
    },
    signal,
  );
}

/** `claimed` or `already` may be sent. `refused` is an error answer. `lost` is no answer. */
export type ClaimHold = 'claimed' | 'already' | 'refused' | 'lost';

/** A 4xx with an error code is the server's answer. A 5xx or a dropped call is not. */
function claimRefusal(status: number, body: unknown): ApiOutcome<'refused'> | null {
  if (status === 401 || status === 429 || status < 400 || status >= 500) return null;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  return typeof body.error === 'string' ? ok('refused') : null;
}

function claimBody(
  requestId: string,
  signature: string,
  baseUnits: string,
  sol: SolPricePair | null,
) {
  return {
    requestId,
    signature,
    baseUnits,
    ...(sol === null
      ? {}
      : {
          sol: {
            price: sol.price.toString(),
            conf: sol.conf.toString(),
            portfolio: sol.portfolio.toString(),
          },
        }),
  };
}

/**
 * Stores the signature and the base units. `refused` means the server answered
 * with something other than claimed or already, so the journal row can go.
 * `lost` means the call did not answer: the claim may still have been stored.
 */
export async function claimAsk(
  requestId: string,
  signature: string,
  baseUnits: string,
  sol: SolPricePair | null,
  signal: AbortSignal,
  deps: ApiCallDeps = { getToken: getAccessToken },
): Promise<ClaimHold> {
  const outcome = await callApi(
    {
      path: '/api/allowance/claim',
      method: 'POST',
      body: claimBody(requestId, signature, baseUnits, sol),
      signal,
      read: (value) => {
        const parsed = ClaimBody.safeParse(value);
        return parsed.success ? ok(parsed.data.outcome) : unavailable();
      },
      readError: claimRefusal,
    },
    { ...deps, deadlineMs: deps.deadlineMs ?? CLAIM_DEADLINE_MS },
  );
  return outcome.kind === 'ok' ? outcome.value : 'lost';
}

export function toTradeAsk(
  route: RouteBodyType,
  amount: bigint,
  mints: { readonly input: Address; readonly output: Address },
): TradeAsk | null {
  if (route.inputMint !== mints.input || route.outputMint !== mints.output) return null;
  if (BigInt(route.inAmount) !== amount) return null;
  const swap = ixOf(route.swap);
  if (swap === null) return null;
  const setup = ixList(route.setup);
  const other = ixList(route.other);
  if (setup === null || other === null) return null;
  const cleanup = route.cleanup === null ? null : ixOf(route.cleanup);
  if (route.cleanup !== null && cleanup === null) return null;
  return {
    inputMint: route.inputMint,
    outputMint: route.outputMint,
    amount,
    minimum: BigInt(route.minimum),
    instructions: { setup, swap, cleanup, other },
    addressLookupTables: tablesOf(route.tables),
  };
}

function ixList(rows: RouteBodyType['setup']): RouteInstruction[] | null {
  const list: RouteInstruction[] = [];
  for (const row of rows) {
    const ix = ixOf(row);
    if (ix === null) return null;
    list.push(ix);
  }
  return list;
}

function ixOf(row: RouteBodyType['swap']): RouteInstruction | null {
  try {
    return {
      programAddress: row.programAddress,
      accounts: row.accounts.map((account) => ({
        address: account.address,
        isSigner: account.isSigner,
        isWritable: account.isWritable,
      })),
      data: Uint8Array.from(getBase64Encoder().encode(row.data)),
    };
  } catch {
    return null;
  }
}

function tablesOf(tables: RouteBodyType['tables']): TradeAsk['addressLookupTables'] {
  const out: Record<string, Address[]> = {};
  for (const [key, addresses] of Object.entries(tables)) {
    if (!isAddress(key)) continue;
    out[key] = [...addresses];
  }
  return out;
}
