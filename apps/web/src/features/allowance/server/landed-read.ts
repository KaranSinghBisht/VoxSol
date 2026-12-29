import 'server-only';
import { getBase64Encoder, isAddress, type Address } from '@solana/kit';
import { decodeSignV2, decodeSwigState, findSwigWalletAddress } from '@voxsol/allowance';
import { markAllowancePaid, readClaimedAsk, type ClaimedAsk, type Db } from '@voxsol/db';
import * as z from 'zod';
import { readRpc, ServerRpcError, type ServerRpcOptions } from '@/features/chain/server/server-rpc';
import { landedRefusal, type Landed, type ProvenAsk } from './landed';
import { parseClaimedTransaction } from './landed-parse';

const AccountInfo = z.object({
  value: z.object({ data: z.tuple([z.string(), z.literal('base64')]) }).nullable(),
});

export type PaidProof = 'none' | 'marked' | 'already' | 'unproven';

type ReadLanded = (options: ServerRpcOptions, signature: string) => Promise<Landed | null>;

function proven(ask: ClaimedAsk, wallet: Address): ProvenAsk {
  return {
    kind: ask.kind,
    amount: ask.amount,
    unit: ask.unit,
    token: ask.token,
    from: ask.from,
    to: ask.to,
    contact: ask.contact !== null && isAddress(ask.contact) ? ask.contact : null,
    wallet,
    baseUnits: ask.baseUnits,
    claimedAt: Math.floor(ask.claimedAt.getTime() / 1000),
  };
}

async function configBytes(options: ServerRpcOptions, config: Address): Promise<Uint8Array | null> {
  try {
    const answer = await readRpc(options, 'getAccountInfo', [
      config,
      { commitment: 'finalized', encoding: 'base64' },
    ]);
    if (answer.kind === 'error') return null;
    const parsed = AccountInfo.safeParse(answer.result);
    const data = parsed.success ? parsed.data.value?.data[0] : undefined;
    return data === undefined ? null : Uint8Array.from(getBase64Encoder().encode(data));
  } catch (error) {
    if (error instanceof ServerRpcError) return null;
    throw error;
  }
}

async function swigOf(
  options: ServerRpcOptions,
  config: Address,
  wallet: Address,
): Promise<{ root: Address | null; swigWallet: Address | null }> {
  const bytes = await configBytes(options, config);
  if (bytes === null) return { root: null, swigWallet: null };
  try {
    const state = decodeSwigState(bytes);
    const root = state.roles.find((role) => role.id === 0)?.authority ?? null;
    const derived = await findSwigWalletAddress(config);
    return { root, swigWallet: derived === wallet ? wallet : null };
  } catch {
    return { root: null, swigWallet: null };
  }
}

/** The finalized transaction, or null when the node gave no usable answer. */
export async function readLanded(
  options: ServerRpcOptions,
  signature: string,
): Promise<Landed | null> {
  let result: unknown;
  try {
    const answer = await readRpc(options, 'getTransaction', [
      signature,
      { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 1 },
    ]);
    if (answer.kind === 'error' || answer.result === null) return null;
    result = answer.result;
  } catch (error) {
    if (error instanceof ServerRpcError) return null;
    throw error;
  }
  const parsed = parseClaimedTransaction(result);
  if (parsed === null) return null;
  const sign = parsed.instructions.map((ix) => decodeSignV2(ix)).find((decoded) => decoded.ok);
  if (sign === undefined) {
    return {
      succeeded: !parsed.failed,
      root: null,
      swigWallet: null,
      tokens: parsed.tokens,
      sol: parsed.sol,
      blockTime: parsed.blockTime,
    };
  }
  const swig = await swigOf(options, sign.value.config, sign.value.wallet);
  return {
    succeeded: !parsed.failed,
    ...swig,
    tokens: parsed.tokens,
    sol: parsed.sol,
    blockTime: parsed.blockTime,
  };
}

/**
 * Marks the ask only when the finalized transaction is the claimed one.
 * No row is `none`. A mark that does not land, or a chain the server cannot
 * prove, is `unproven`: the claim stays. The browser drops its journal row
 * once the chain is final, and this check is tried again on the next read.
 */
export async function provePaidAsk(
  db: Db,
  userId: string,
  signature: string,
  options: ServerRpcOptions | null,
  read: ReadLanded = readLanded,
): Promise<PaidProof> {
  const ask = await readClaimedAsk(db, userId, signature);
  if (ask === null) return 'none';
  if (ask.paid) return 'already';
  if (options === null || ask.wallet === null || !isAddress(ask.wallet)) return 'unproven';
  const landed = await read(options, signature);
  if (landed === null || landedRefusal(proven(ask, ask.wallet), landed) !== null) return 'unproven';
  const marked = await markAllowancePaid(db, userId, signature);
  return marked === 'gone' ? 'unproven' : marked;
}
