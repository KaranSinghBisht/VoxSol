import { isSolanaAddress } from '@voxsol/intents/address';
import * as z from 'zod';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type MintFacts } from './facts';

/**
 * Reads a mint from the `value` of a getAccountInfo answer with
 * `encoding: "jsonParsed"`, the shape every Solana RPC (Helius included)
 * returns. Checked on 7 Dec 2026 against USDC and against PayPal USD
 * (2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo), a Token-2022 mint with a
 * permanent delegate, a transfer fee and a transfer hook.
 */

const Address = z.string().refine(isSolanaAddress);

const Extension = z.object({ extension: z.string().max(64), state: z.unknown() });
const PermanentDelegate = z.object({ delegate: Address.nullable() });
const TransferHook = z.object({ programId: Address.nullable() });
const TransferFee = z.object({
  newerTransferFee: z.object({ transferFeeBasisPoints: z.number().int().min(0).max(10_000) }),
});

const MintAccount = z.object({
  owner: z.enum([TOKEN_PROGRAM, TOKEN_2022_PROGRAM]),
  data: z.object({
    parsed: z.object({
      type: z.literal('mint'),
      info: z.object({
        decimals: z.number().int().min(0).max(255),
        mintAuthority: Address.nullable(),
        freezeAuthority: Address.nullable(),
        extensions: z.array(Extension).max(64).optional(),
      }),
    }),
  }),
});

type Extensions = readonly z.infer<typeof Extension>[];

/** The mint's facts, or null when `value` isn't a parsed mint account of either token program. */
export function parseMintAccount(value: unknown): MintFacts | null {
  const account = MintAccount.safeParse(value);
  if (!account.success) return null;
  const { info } = account.data.data.parsed;
  const extensions = info.extensions ?? [];
  const controls = token2022Controls(extensions);
  if (controls === null) return null;
  return {
    program: account.data.owner,
    decimals: info.decimals,
    mintAuthority: info.mintAuthority,
    freezeAuthority: info.freezeAuthority,
    extensions: extensions.map((entry) => entry.extension).sort(),
    ...controls,
  };
}

type Controls = Pick<
  MintFacts,
  'permanentDelegate' | 'transferHookProgram' | 'transferFeeBasisPoints'
>;

/** The three Token-2022 controls a warning depends on, or null if one of them is malformed. */
function token2022Controls(extensions: Extensions): Controls | null {
  const delegate = stateOf(extensions, 'permanentDelegate', PermanentDelegate);
  const hook = stateOf(extensions, 'transferHook', TransferHook);
  const fee = stateOf(extensions, 'transferFeeConfig', TransferFee);
  if (delegate === MALFORMED || hook === MALFORMED || fee === MALFORMED) return null;
  return {
    permanentDelegate: delegate?.delegate ?? null,
    transferHookProgram: hook?.programId ?? null,
    transferFeeBasisPoints: fee?.newerTransferFee.transferFeeBasisPoints ?? null,
  };
}

const MALFORMED = Symbol('malformed');

/** The named extension's state, null when the mint doesn't have it, or MALFORMED. */
function stateOf<T>(
  extensions: Extensions,
  name: string,
  schema: z.ZodType<T>,
): T | null | typeof MALFORMED {
  const entry = extensions.find((candidate) => candidate.extension === name);
  if (entry === undefined) return null;
  const state = schema.safeParse(entry.state);
  return state.success ? state.data : MALFORMED;
}
