/**
 * The spend guard's limits and prices, as migrations/0015_spend_guard.sql
 * compiles them into the database, which enforces them. This copy is for
 * the app to read and show; test/spend.test.ts reads the database's own
 * and fails if the two differ. Changing a rule takes a new migration that
 * replaces the SQL functions, and this file, in one reviewed commit.
 *
 * Amounts are micro-rupees (one millionth of a rupee), GST included,
 * always rounded up.
 */
export const SPEND_RULES = {
  /** Rs 10 a day for each user, by India's day (UTC+05:30). */
  dailyLimit: 10_000_000,
  /** Rs 1,000 a month for the whole app, about 1% of the Sarvam credit (Rs 1,00,100, 2 Dec 2026). */
  monthlyBudget: 1_000_000_000,
  /** The longest recording one call may be charged for: the app's own cap (Sarvam's REST takes 30 s). */
  sttMaxSeconds: 15,
  /** The longest text one call may speak (Sarvam takes 2,500 characters a request). */
  ttsMaxCharacters: 600,
  /**
   * Saaras v4: Rs 0.49 a minute on pay as you go, billed per second, plus
   * 18% GST: 490,000 x 1.18 micro-rupees a minute.
   * https://docs.sarvam.ai/api/getting-started/pricing, checked 8 Dec 2026.
   */
  sttPerMinute: 578_200,
  /**
   * Bulbul v4 Flash: Rs 2.00 per 1,000 characters on pay as you go, plus
   * 18% GST: 2,000,000 x 1.18 micro-rupees per 1,000 characters. Same page.
   */
  ttsPerThousand: 2_360_000,
} as const;

/** What the guard prices: whole seconds of audio heard, or characters spoken. */
export const SPEND_KINDS = ['speech_to_text', 'text_to_speech'] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];

/** The most units one call of `kind` may reserve. */
export function maxUnits(kind: SpendKind): number {
  return kind === 'speech_to_text' ? SPEND_RULES.sttMaxSeconds : SPEND_RULES.ttsMaxCharacters;
}

/**
 * What `units` of `kind` cost at most, in micro-rupees, rounded up: the
 * same arithmetic as voxsol.spend_cost, for showing a figure. The database
 * prices every reservation itself; nothing it charges comes from here.
 */
export function spendCost(kind: SpendKind, units: number): number {
  if (!Number.isSafeInteger(units) || units < 0 || units > maxUnits(kind)) {
    throw new RangeError('units out of range');
  }
  return kind === 'speech_to_text'
    ? Math.ceil((units * SPEND_RULES.sttPerMinute) / 60)
    : Math.ceil((units * SPEND_RULES.ttsPerThousand) / 1000);
}
