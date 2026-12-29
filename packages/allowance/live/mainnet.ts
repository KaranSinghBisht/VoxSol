// Reads of mainnet for the fork, over Helius with HELIUS_API_KEY in a
// header. Accounts only: nothing here can send a transaction.

import { getBase64Encoder, type Address } from '@solana/kit';
import * as z from 'zod';

const URL = 'https://mainnet.helius-rpc.com/';
/** Accounts per getMultipleAccounts, Solana's own limit. */
const MOST = 100;

const Account = z
  .object({
    data: z.tuple([z.string(), z.literal('base64')]),
    executable: z.boolean(),
    lamports: z.number(),
    owner: z.string(),
  })
  .nullable();
const Answer = z.object({ result: z.object({ value: z.array(Account) }) });

export interface MainnetAccount {
  readonly owner: string;
  readonly executable: boolean;
  readonly lamports: bigint;
  readonly data: Uint8Array;
}

/** Waits after an HTTP 429 from Helius's free plan, which limits requests per second. */
const BUSY_WAITS_MS = [1_000, 2_000, 4_000, 8_000];

function post(addresses: readonly Address[]): Promise<Response> {
  return fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.HELIUS_API_KEY ?? '' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getMultipleAccounts',
      params: [addresses, { encoding: 'base64', commitment: 'confirmed' }],
    }),
    signal: AbortSignal.timeout(60_000),
  });
}

/** A read, asked again after a short wait while Helius answers "too many requests". */
async function postPatiently(addresses: readonly Address[]): Promise<Response> {
  let response = await post(addresses);
  for (const ms of BUSY_WAITS_MS) {
    if (response.status !== 429) return response;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, ms));
    response = await post(addresses);
  }
  return response;
}

async function read(addresses: readonly Address[]): Promise<(MainnetAccount | null)[]> {
  const response = await postPatiently(addresses);
  if (!response.ok) throw new Error(`mainnet answered HTTP ${String(response.status)}`);
  const { result } = Answer.parse(await response.json());
  return result.value.map((account) =>
    account === null
      ? null
      : {
          owner: account.owner,
          executable: account.executable,
          lamports: BigInt(account.lamports),
          data: Uint8Array.from(getBase64Encoder().encode(account.data[0])),
        },
  );
}

/** Accounts from mainnet, in the order asked: null where there is none. */
export async function readAccounts(addresses: readonly Address[]) {
  const found: (MainnetAccount | null)[] = [];
  for (let at = 0; at < addresses.length; at += MOST) {
    found.push(...(await read(addresses.slice(at, at + MOST))));
  }
  return found;
}
