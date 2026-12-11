import { address, type Address } from '@solana/kit';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';

/**
 * The compiled values this slice pins to the Swig program and uses to derive
 * and read an allowance. Every one is a source constant: a response, a preset
 * or a server body can never replace them. The two pin values (the program
 * data account and the deployment slot) are compared against
 * packages/allowance/swig-live.json by a drift test, so a Swig upgrade that
 * no one reviewed fails the build instead of silently changing what the
 * browser signs for.
 */

/** The Swig program's data account, whose deployment slot is the pin. */
export const SWIG_PROGRAM_DATA: Address = address('Bb6gN8CtkMXf7cfXKnWysmdBg5B8EZfP5kus5TsyH5Es');

/** The slot at which the pinned Swig build was deployed (swig-live.json, 10 Dec 2026). */
export const SWIG_DEPLOY_SLOT = 479_889_722n;

/** The BPF upgradeable loader, which owns the Swig program and its data account. */
export const UPGRADEABLE_LOADER: Address = address('BPFLoaderUpgradeab1e11111111111111111111111');

/** Hashed into an allowance id with the wallet address and one byte n, no separator. */
export const ID_DOMAIN = new TextEncoder().encode('voxsol:allowance:v1');

/** One of the beta's three tokens, with the mint and decimals from @voxsol/intents. */
export interface AllowanceToken {
  readonly symbol: TokenSymbol;
  readonly mint: Address;
  readonly decimals: number;
}

/**
 * The three tokens an allowance holds, in the order balances.ts reads them.
 * SOL uses the wrapped SOL mint (the registry's SOL entry), which is the mint
 * the trade role caps.
 */
export const ALLOWANCE_TOKENS: readonly AllowanceToken[] = Object.freeze([
  Object.freeze({ symbol: 'SOL', mint: address(TOKENS.SOL.mint), decimals: TOKENS.SOL.decimals }),
  Object.freeze({
    symbol: 'USDC',
    mint: address(TOKENS.USDC.mint),
    decimals: TOKENS.USDC.decimals,
  }),
  Object.freeze({
    symbol: 'USDT',
    mint: address(TOKENS.USDT.mint),
    decimals: TOKENS.USDT.decimals,
  }),
]);
