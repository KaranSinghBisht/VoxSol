import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { nearName, parseCommand } from '../src/index';
import { HINDI_NUMBERS, ON_THE_ENGLISH_PAGE, ON_THE_HINDI_PAGE, SAVED } from './heard';

const lines = (table: string): string[][] =>
  table
    .trim()
    .split('\n')
    .map((line) => line.split(' | '));

/** What the app does with words it heard: the rules, then a name by its sound if they know nobody by it. */
function intentOf(text: string): Intent {
  const intent = parseCommand(text, { contacts: SAVED });
  if (intent.type !== 'unknown' || intent.reason !== 'unknown_contact') return intent;
  return nearName(text, SAVED)?.intent ?? intent;
}

function inWords(intent: Intent): string {
  switch (intent.type) {
    case 'send':
      return `send ${intent.contact} ${intent.token} ${intent.amount.value} ${intent.amount.unit}`;
    case 'swap':
      return `swap ${intent.from} ${intent.to} ${intent.amount.value} ${intent.amount.unit}`;
    case 'get_price':
      return `price ${intent.token}`;
    case 'get_portfolio':
      return 'portfolio';
    case 'unknown':
      return `refused: ${intent.reason}`;
    default:
      return intent.type;
  }
}

interface Row {
  readonly heard: string;
  readonly wanted: string;
  /** What the app reads: as wanted, unless the table says otherwise. */
  readonly reads: string;
}

const rows: Row[] = [ON_THE_HINDI_PAGE, ON_THE_ENGLISH_PAGE].flatMap((table) =>
  lines(table).map(([, heard = '', wanted = '', reads]) => ({
    heard,
    wanted,
    reads: reads ?? wanted,
  })),
);
const numbers = lines(HINDI_NUMBERS).map(([value = '', heard = '', reads]) => {
  const wanted = `send Rahul USDC ${value} inr`;
  return { heard, wanted, reads: reads ?? wanted };
});

describe('commands as Sarvam wrote them', () => {
  it('are all here', () => {
    expect([rows.length, numbers.length]).toEqual([206, 114]);
  });

  it('are read as the table says, every one', () => {
    for (const { heard, wanted, reads } of [...rows, ...numbers]) {
      expect(inWords(intentOf(heard)), `${heard} (wanted: ${wanted})`).toBe(reads);
    }
  });

  it('are never a payment to somebody else, or of another amount', () => {
    for (const { heard, wanted } of [...rows, ...numbers]) {
      const got = inWords(intentOf(heard));
      if (!got.startsWith('send ')) continue;
      const [, who, , value, unit] = got.split(' ');
      const [, wantedWho, , wantedValue, wantedUnit] = wanted.split(' ');
      expect([who, value], heard).toEqual([wantedWho, wantedValue]);
      expect(unit === 'inr', heard).toBe(wantedUnit === 'inr');
    }
  });

  it('are read as they were meant 9 times in 10, and refused otherwise', () => {
    const all = [...rows, ...numbers];
    const refused = ({ reads }: Row) => /^(?:refused: |cancel$)/.test(reads);
    const asMeant = (row: Row) =>
      row.wanted === 'nothing' ? refused(row) : row.wanted === row.reads;
    const missed = all.filter((row) => !asMeant(row));
    expect(missed.length / all.length).toBeLessThan(0.1);
    // Those read as something else say "USD" or USDT for USDC: a dollar either way.
    expect(missed.filter((row) => !refused(row)).length).toBeLessThanOrEqual(4);
  });
});
