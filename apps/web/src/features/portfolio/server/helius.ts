import 'server-only';
import type { Address } from '@solana/kit';
import * as z from 'zod';
import type { WalletBalances } from '../holdings';
import { TOKENS } from '../tokens';
import { fetchJson, parseShape, UpstreamError, type Fetch } from './upstream';

/**
 * Helius mainnet RPC. The key travels in the `x-api-key` header, never in the
 * URL: Next.js records every fetch URL in its tracing spans, and anything that
 * later exports those spans (Sentry, OpenTelemetry) would receive the key.
 */
const HELIUS_MAINNET_RPC = 'https://mainnet.helius-rpc.com/';

/**
 * The mints whose token accounts the portfolio reads: wrapped SOL, USDC and
 * USDT. Asking per mint keeps each answer small however many other accounts
 * the wallet owns, so a wallet full of spam can't slow or break the card.
 */
const TRACKED_MINTS: readonly string[] = Object.values(TOKENS).map((token) => token.mint);

/**
 * A JSON-RPC answer carries a result or an error. Only the error's code is
 * kept: its message can quote the request.
 */
const RpcEnvelope = z.object({
  jsonrpc: z.literal('2.0'),
  result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

/**
 * Lamports. JSON numbers lose precision past 2^53 lamports (about nine
 * million SOL), so a balance that large is approximate; it is still accepted.
 */
const BalanceResult = z.object({
  value: z.number().nonnegative().refine(Number.isInteger, 'Expected whole lamports'),
});

const TokenAccountsResult = z.object({
  value: z.array(
    z.object({
      account: z.object({
        data: z.object({
          parsed: z.object({
            info: z.object({
              mint: z.string(),
              // Base units as a string, so they are exact at any size.
              tokenAmount: z.object({ amount: z.string().regex(/^\d+$/) }),
            }),
          }),
        }),
      }),
    }),
  ),
});

export interface HeliusOptions {
  /** HELIUS_API_KEY, sent as the `x-api-key` header. */
  readonly apiKey: string;
  readonly fetch?: Fetch;
}

/** A wallet's SOL balance and its token accounts for the tracked mints, from Helius. */
export async function fetchWalletBalances(
  address: Address,
  options: HeliusOptions,
): Promise<WalletBalances> {
  const confirmed = { commitment: 'confirmed' };
  const balance = callRpc(options, 'getBalance', [address, confirmed], BalanceResult);
  const perMint = Promise.all(
    TRACKED_MINTS.map((mint) =>
      callRpc(
        options,
        'getTokenAccountsByOwner',
        [address, { mint }, { ...confirmed, encoding: 'jsonParsed' }],
        TokenAccountsResult,
      ),
    ),
  );
  const [lamports, accounts] = await Promise.all([balance, perMint]);
  return {
    lamports: BigInt(lamports.value),
    tokenAccounts: accounts.flatMap((result) =>
      result.value.map(({ account }) => ({
        mint: account.data.parsed.info.mint,
        amount: BigInt(account.data.parsed.info.tokenAmount.amount),
      })),
    ),
  };
}

/**
 * One JSON-RPC call to Helius mainnet, its result checked against `schema`.
 * Every failure is an UpstreamError with fixed words: the key stays in the
 * header, and an RPC error keeps only its code. Also used by the token
 * facts job (features/jobs/server/helius-mint-reader.ts).
 */
export async function callRpc<T>(
  options: HeliusOptions,
  method: string,
  params: readonly unknown[],
  schema: z.ZodType<T>,
): Promise<T> {
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': options.apiKey },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  };
  const envelope = parseShape(
    'helius',
    RpcEnvelope,
    await fetchJson('helius', new URL(HELIUS_MAINNET_RPC), init, options.fetch),
  );
  if (envelope.error) {
    throw new UpstreamError('helius', 'rpc', `${method} error ${rpcCode(envelope.error.code)}`);
  }
  return parseShape('helius', schema, envelope.result);
}

/** The codes JSON-RPC reserves for its own errors, where Solana's RPC errors also live. */
const RPC_CODE_MIN = -32768;
const RPC_CODE_MAX = -32000;

/**
 * The error code, for the log. It comes from the response, so it is logged
 * only as a whole number in the range JSON-RPC reserves: a number from a
 * fixed range of 769 can't carry a name or a message. Any other value is
 * logged as "outside the JSON-RPC range". `method` is our own constant.
 */
function rpcCode(code: number): string {
  const known = Number.isInteger(code) && code >= RPC_CODE_MIN && code <= RPC_CODE_MAX;
  return known ? String(code) : 'outside the JSON-RPC range';
}
