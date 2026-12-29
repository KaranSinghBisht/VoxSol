import 'server-only';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import * as z from 'zod';
import { TOKEN_POLICY } from '@/features/token-policy/facts';
import { tokenWarnings, type TokenWarningKey } from '@/features/token-policy/warnings';
import { masked, READ_ONLY, structured, type ToolDefinition } from './tool-kit';

/** The warnings as fixed English sentences, as messages/en.json words them ("TokenWarning"). */
const WARNING_TEXT: Readonly<Record<TokenWarningKey, (token: string, issuer: string) => string>> = {
  clawback: (token, issuer) => `The issuer of ${token}, ${issuer}, can take it out of any wallet.`,
  freeze: (token, issuer) =>
    `The issuer of ${token}, ${issuer}, can freeze it in any wallet. Frozen ${token} can't be moved.`,
  transfer_fee: (token, issuer) =>
    `The issuer of ${token}, ${issuer}, can charge a fee each time it is sent.`,
  transfer_hook: (token, issuer) =>
    `The issuer of ${token}, ${issuer}, can block any transfer of it.`,
};

export const TokenOutput = z.strictObject({
  tokens: z.array(
    z.strictObject({
      symbol: z.enum(TOKEN_SYMBOLS),
      name: z.string(),
      mint: z.string(),
      decimals: z.number().int(),
      issuer: z.string().nullable(),
      warnings: z.array(z.string()),
    }),
  ),
  supported: z.array(z.enum(TOKEN_SYMBOLS)),
});
export type TokenOutput = z.infer<typeof TokenOutput>;

/** The beta tokens whose symbol or name contains the query, ignoring case: our list, nothing else. */
export function findTokens(query: string): TokenOutput {
  const wanted = query.trim().toLowerCase();
  const matches = TOKEN_SYMBOLS.filter(
    (symbol: TokenSymbol) =>
      symbol.toLowerCase().includes(wanted) || TOKENS[symbol].name.toLowerCase().includes(wanted),
  );
  return {
    tokens: matches.map((symbol) => ({
      symbol,
      name: TOKENS[symbol].name,
      mint: masked(TOKENS[symbol].mint),
      decimals: TOKENS[symbol].decimals,
      issuer: TOKEN_POLICY[symbol].issuer,
      warnings: tokenWarnings(symbol).map((warning) =>
        WARNING_TEXT[warning.key](warning.values.token, warning.values.issuer),
      ),
    })),
    supported: [...TOKEN_SYMBOLS],
  };
}

/**
 * `find_token`: looks a token up in the beta's own list (SOL, USDC, USDT),
 * with the issuer's powers over it. The query is only compared, never
 * echoed back, so text a model was fed can't come back out through it.
 */
export const FIND_TOKEN: ToolDefinition = {
  name: 'find_token',
  scope: 'read',
  register: (server, _context, options) => {
    server.registerTool(
      'find_token',
      {
        title: 'VoxSol tokens',
        description:
          'Looks up a token VoxSol supports by symbol or name. Only SOL, USDC and USDT are supported; each comes with what its issuer can do to it, such as freezing it.',
        inputSchema: z.strictObject({ query: z.string().min(1).max(32) }),
        outputSchema: TokenOutput,
        annotations: READ_ONLY,
        ...options,
      },
      ({ query }) => structured(findTokens(query)),
    );
  },
};
