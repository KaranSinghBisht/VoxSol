import { getAddressEncoder, getProgramDerivedAddress, type Address } from '@solana/kit';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { ASSOCIATED_TOKEN_PROGRAM, TOKEN_PROGRAM } from './programs';

const addressEncoder = getAddressEncoder();

/**
 * The associated token account of `owner` for `mint`: the address the
 * Associated Token program derives from (owner, token program, mint). Derived
 * here, never taken from a server.
 */
export async function associatedTokenAddress(
  owner: Address,
  mint: Address,
  tokenProgram: Address = TOKEN_PROGRAM,
): Promise<Address> {
  const [address] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [
      addressEncoder.encode(owner),
      addressEncoder.encode(tokenProgram),
      addressEncoder.encode(mint),
    ],
  });
  return address;
}

/** The mint of a registry token. SOL's is the wrapped SOL mint. */
export function mintOf(symbol: TokenSymbol): Address {
  return TOKENS[symbol].mint as Address;
}

/**
 * The wallet's associated token accounts for every token in the registry,
 * wrapped SOL included. Every registry mint lives under the classic Token
 * program (see `@voxsol/intents/tokens`).
 */
export function userTokenAccountsOf(wallet: Address): Promise<Address[]> {
  return Promise.all(TOKEN_SYMBOLS.map((symbol) => associatedTokenAddress(wallet, mintOf(symbol))));
}
