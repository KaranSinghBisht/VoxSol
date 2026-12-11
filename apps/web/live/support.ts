import { address } from '@solana/kit';
import type { ScreeningVerdict } from '@/features/screening/screen';

/**
 * A public wallet of an exchange's: a quote or a simulation needs one that
 * holds the tokens. Nothing is ever signed for it. REHEARSAL_WALLET names another.
 */
export const WALLET = address(
  process.env.REHEARSAL_WALLET ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
);
export const USER = { id: 'rehearsal', wallet: WALLET, onboarded: true } as const;

/** What the server logged since the last call, to print beside a refusal. */
export function serverWords() {
  let words: string[] = [];
  return {
    log: (event: string, fields: object = {}) => {
      words.push(`${event} ${JSON.stringify(fields)}`);
    },
    taken: () => {
      const said = words.join(' ');
      words = [];
      return said;
    },
  };
}

/** Screening reads the database, so here every address is clear. */
export function clear(): Promise<ScreeningVerdict> {
  return Promise.resolve({ outcome: 'clear', list: { publishedOn: '2026-12-11', fetchedAt: 0 } });
}

export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}
