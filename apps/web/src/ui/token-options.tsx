import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SelectOption } from './select/select';
import { TokenLogo } from './token-logo';

/** The tokens VoxSol handles, each with its logo, for a drop-down list. */
export const TOKEN_OPTIONS: readonly SelectOption<TokenSymbol>[] = TOKEN_SYMBOLS.map((symbol) => ({
  value: symbol,
  label: symbol,
  icon: <TokenLogo symbol={symbol} className="size-6" />,
}));
