import type { TokenSymbol } from '@voxsol/intents/tokens';
import { TOKEN_POLICY, type MintFacts } from './facts';

/**
 * What a user should hear before buying a token, as keys under
 * "TokenWarning" in the message files, in the order they are heard:
 *
 * - clawback: the issuer can move or burn it out of any wallet (a Token-2022 permanent delegate)
 * - freeze: the issuer can freeze the token in any wallet
 * - transfer_fee: the issuer can charge a fee on every transfer (Token-2022)
 * - transfer_hook: the issuer can make every transfer run its own program, which can refuse it (Token-2022)
 */
export const TOKEN_WARNING_KEYS = ['clawback', 'freeze', 'transfer_fee', 'transfer_hook'] as const;

export type TokenWarningKey = (typeof TOKEN_WARNING_KEYS)[number];

/** A warning ready to translate: `t(`TokenWarning.${key}`, values)`. */
export interface TokenWarning {
  readonly key: TokenWarningKey;
  readonly values: { readonly token: string; readonly issuer: string };
}

/** The warnings a mint's facts call for, in the order a user should hear them. */
export function warningKeysFor(facts: MintFacts): TokenWarningKey[] {
  const applies: Record<TokenWarningKey, boolean> = {
    clawback: facts.permanentDelegate !== null,
    freeze: facts.freezeAuthority !== null,
    transfer_fee: facts.transferFeeBasisPoints !== null,
    transfer_hook: facts.extensions.includes('transferHook'),
  };
  return TOKEN_WARNING_KEYS.filter((key) => applies[key]);
}

/**
 * The warnings for a beta token, from its recorded facts: none for SOL; that
 * the issuer can freeze it for USDC and USDT. The plan speaks these before a
 * purchase, except for USDC and USDT, whose freeze power is well known; the
 * screen can still show them. A token whose facts call for a warning always
 * has an issuer to name (a test holds every entry to that).
 */
export function tokenWarnings(symbol: TokenSymbol): TokenWarning[] {
  const { issuer, facts } = TOKEN_POLICY[symbol];
  return warningKeysFor(facts).map((key) => ({
    key,
    values: { token: symbol, issuer: issuer ?? symbol },
  }));
}
