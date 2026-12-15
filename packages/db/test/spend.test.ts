import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toDbError } from '../src/errors.ts';
import {
  readSpendStanding,
  reserveSpend,
  settleSpend,
  type SpendReservation,
} from '../src/spend/spend.ts';
import { SPEND_RULES, spendCost, type SpendKind } from '../src/spend/spend-rules.ts';
import { eraseUser } from '../src/users/erase.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newUser } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

/** The most one text-to-speech call may cost: 600 characters. */
const LONGEST_TTS = spendCost('text_to_speech', SPEND_RULES.ttsMaxCharacters);

function callIdOf(reservation: SpendReservation): string {
  if (reservation.outcome !== 'reserved') throw new Error(`refused: ${reservation.outcome}`);
  return reservation.callId;
}

/** Runs raw SQL as the app and returns the DbError code it fails with, or 'succeeded'. */
async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return toDbError(error).code;
  }
  return 'succeeded';
}

/** Sets this month's app-wide counter, as the owner (tests only). */
async function setMonthSpent(spent: number): Promise<void> {
  await database.asOwner(
    (sql) => sql`
      insert into voxsol.spend_monthly (month, spent)
      select p.month, ${spent} from voxsol.spend_period(voxsol.clock()) p
      on conflict (month) do update set spent = excluded.spent
    `,
  );
}

async function monthSpent(): Promise<number> {
  const user = await newUser(database.app);
  return (await readSpendStanding(database.app, user.id)).monthSpent;
}

describe('the rules', () => {
  it('are the same in the database as in the code', async () => {
    const [rules] = await database.app`select * from voxsol.spend_rules()`;
    expect(rules).toEqual({
      daily_limit: String(SPEND_RULES.dailyLimit),
      monthly_budget: String(SPEND_RULES.monthlyBudget),
      stt_max_seconds: SPEND_RULES.sttMaxSeconds,
      tts_max_characters: SPEND_RULES.ttsMaxCharacters,
      stt_per_minute: String(SPEND_RULES.sttPerMinute),
      tts_per_thousand: String(SPEND_RULES.ttsPerThousand),
      llm_max_tokens: SPEND_RULES.llmMaxTokens,
      llm_per_million: String(SPEND_RULES.llmPerMillion),
    });
  });

  it('price every unit the same way in both, rounded up', async () => {
    const cases: (readonly [SpendKind, number])[] = [
      ...Array.from(
        { length: SPEND_RULES.sttMaxSeconds + 1 },
        (_, units) => ['speech_to_text' as const, units] as const,
      ),
      ...[0, 1, 2, 7, 99, 333, 599, 600].map(
        (units) => ['text_to_speech' as const, units] as const,
      ),
      ...[0, 1, 2, 1_999, 2_465, 5_000].map((units) => ['language_model' as const, units] as const),
    ];
    for (const [kind, units] of cases) {
      const [row] = await database.app`select voxsol.spend_cost(${kind}, ${units}) as cost`;
      expect([kind, units, Number(row?.cost)]).toEqual([kind, units, spendCost(kind, units)]);
    }
    expect(spendCost('speech_to_text', 1)).toBe(9637);
    expect(spendCost('speech_to_text', 15)).toBe(144_550);
    expect(LONGEST_TTS).toBe(1_416_000);
  });

  it('refuse an unknown kind and units past a cap, in both', async () => {
    expect(() => spendCost('speech_to_text', 16)).toThrow(RangeError);
    expect(() => spendCost('text_to_speech', 601)).toThrow(RangeError);
    expect(() => spendCost('language_model', 5_001)).toThrow(RangeError);
    const sql = (kind: string, units: number) => () =>
      database.app`select voxsol.spend_cost(${kind}, ${units})`;
    expect(await failureOf(sql('speech_to_text', 16))).toBe('invalid_input');
    expect(await failureOf(sql('text_to_speech', 601))).toBe('invalid_input');
    expect(await failureOf(sql('language_model', 5_001))).toBe('invalid_input');
    expect(await failureOf(sql('model', 1))).toBe('invalid_input');
    expect(await failureOf(sql('text_to_speech', -1))).toBe('invalid_input');
  });
});

describe('days and months, in India', () => {
  it.each([
    ['2026-12-08T18:29:59.999Z', '2026-12-08', '2026-12-01'],
    ['2026-12-08T18:30:00.000Z', '2026-12-09', '2026-12-01'],
    ['2026-11-30T18:29:59.999Z', '2026-11-30', '2026-11-01'],
    ['2026-11-30T18:30:00.000Z', '2026-12-01', '2026-12-01'],
  ])('puts %s on day %s of month %s (UTC+05:30)', async (moment, day, month) => {
    const [row] = await database.app`
      select day::text as day, month::text as month
      from voxsol.spend_period(${moment}::timestamptz)
    `;
    expect(row).toEqual({ day, month });
  });
});

/** The SQLSTATE a raw call fails with: which layer refused it. */
async function stateOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return toDbError(error).sqlState;
  }
  return 'succeeded';
}

describe('settle_spend’s own checks', () => {
  // The table's checks (settled_units between 0 and units) would refuse the
  // same values as a second layer, with 23514; these pin the function's own
  // check, which refuses first, with VX008.
  it('refuses more units than reserved, fewer than none, and a second settle, itself', async () => {
    const user = await newUser(database.app);
    const id = callIdOf(
      await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 10 }),
    );
    const settle = (units: number) => () =>
      database.app`select voxsol.settle_spend(${user.id}, ${id}, ${units})`;
    expect(await stateOf(settle(11))).toBe('VX008');
    expect(await stateOf(settle(-1))).toBe('VX008');
    expect(await stateOf(settle(10))).toBe('succeeded');
    expect(await stateOf(settle(0))).toBe('VX008');
  });
});

describe('reserving and settling', () => {
  it('adds the price to the day and the month, and settling gives back the difference', async () => {
    const user = await newUser(database.app);
    const before = await readSpendStanding(database.app, user.id);
    const reservation = await reserveSpend(database.app, user.id, {
      kind: 'text_to_speech',
      units: 600,
    });
    expect(reservation).toMatchObject({ outcome: 'reserved', cost: LONGEST_TTS });
    const during = await readSpendStanding(database.app, user.id);
    expect(during.daySpent).toBe(LONGEST_TTS);
    expect(during.monthSpent - before.monthSpent).toBe(LONGEST_TTS);
    const settled = await settleSpend(database.app, user.id, callIdOf(reservation), 250);
    expect(settled).toBe(spendCost('text_to_speech', 250));
    const after = await readSpendStanding(database.app, user.id);
    expect(after.daySpent).toBe(settled);
    expect(after.monthSpent - before.monthSpent).toBe(settled);
  });

  it('records the call, and settling to zero leaves nothing counted', async () => {
    const user = await newUser(database.app);
    const reservation = await reserveSpend(database.app, user.id, {
      kind: 'speech_to_text',
      units: 4,
    });
    expect(await settleSpend(database.app, user.id, callIdOf(reservation), 0)).toBe(0);
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(0);
    const calls = await database.app`
      select kind, units, reserved::int, settled_units, settled::int from voxsol.spend_calls
      where user_id = ${user.id}
    `;
    expect(calls).toEqual([
      {
        kind: 'speech_to_text',
        units: 4,
        reserved: spendCost('speech_to_text', 4),
        settled_units: 0,
        settled: 0,
      },
    ]);
  });

  it('settles a call once, within what it reserved, and only for its own user', async () => {
    const user = await newUser(database.app);
    const other = await newUser(database.app);
    const id = callIdOf(
      await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 10 }),
    );
    await expectDbError(settleSpend(database.app, user.id, id, 11), 'invalid_input');
    await expectDbError(settleSpend(database.app, other.id, id, 5), 'invalid_input');
    await expectDbError(settleSpend(database.app, user.id, id, -1), 'invalid_input');
    await settleSpend(database.app, user.id, id, 10);
    await expectDbError(settleSpend(database.app, user.id, id, 0), 'invalid_input');
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(
      spendCost('text_to_speech', 10),
    );
  });

  it('reserves a model call in tokens and gives back what it did not use', async () => {
    const user = await newUser(database.app);
    const most = { kind: 'language_model', units: SPEND_RULES.llmMaxTokens } as const;
    const held = await reserveSpend(database.app, user.id, most);
    expect(held.cost).toBe(spendCost('language_model', SPEND_RULES.llmMaxTokens));
    expect(await settleSpend(database.app, user.id, callIdOf(held), 2_465)).toBe(
      spendCost('language_model', 2_465),
    );
    const { daySpent } = await readSpendStanding(database.app, user.id);
    expect(daySpent).toBe(spendCost('language_model', 2_465));
  });

  it('refuses zero units, units past a cap, an unknown kind and an unknown user', async () => {
    const user = await newUser(database.app);
    const reserve = (kind: string, units: number) =>
      reserveSpend(database.app, user.id, { kind, units } as never);
    await expectDbError(reserve('text_to_speech', 0), 'invalid_input');
    await expectDbError(reserve('speech_to_text', 16), 'invalid_input');
    await expectDbError(reserve('text_to_speech', 601), 'invalid_input');
    await expectDbError(reserve('model', 1), 'invalid_input');
    await expectDbError(
      reserveSpend(database.app, '00000000-0000-4000-8000-000000000000', {
        kind: 'text_to_speech',
        units: 1,
      }),
      'user_not_found',
    );
    expect((await readSpendStanding(database.app, user.id)).daySpent).toBe(0);
  });
});

describe('the daily limit', () => {
  it('lets calls through until the next would pass it, then refuses and writes nothing', async () => {
    const user = await newUser(database.app);
    const fits = Math.floor(SPEND_RULES.dailyLimit / LONGEST_TTS);
    for (let n = 0; n < fits; n += 1) {
      const reservation = await reserveSpend(database.app, user.id, {
        kind: 'text_to_speech',
        units: 600,
      });
      expect(reservation.outcome).toBe('reserved');
    }
    const refused = await reserveSpend(database.app, user.id, {
      kind: 'text_to_speech',
      units: 600,
    });
    expect(refused).toEqual({ outcome: 'daily_limit', cost: LONGEST_TTS });
    const standing = await readSpendStanding(database.app, user.id);
    expect(standing.daySpent).toBe(fits * LONGEST_TTS);
    const [calls] = await database.app`
      select count(*)::int as n from voxsol.spend_calls where user_id = ${user.id}
    `;
    expect(calls?.n).toBe(fits);
    // What is left still fits a smaller call: the limit is exact, not rounded.
    const small = await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 1 });
    expect(small.outcome).toBe('reserved');
  });

  it('is per user, and starts again on the next day in India', async () => {
    const user = await newUser(database.app);
    const other = await newUser(database.app);
    for (let n = 0; n < Math.floor(SPEND_RULES.dailyLimit / LONGEST_TTS); n += 1) {
      await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 600 });
    }
    const tts = { kind: 'text_to_speech', units: 600 } as const;
    expect((await reserveSpend(database.app, user.id, tts)).outcome).toBe('daily_limit');
    expect((await reserveSpend(database.app, other.id, tts)).outcome).toBe('reserved');
    await database.asOwner(
      (sql) => sql`update voxsol.spend_daily set day = day - 1 where user_id = ${user.id}`,
    );
    expect((await reserveSpend(database.app, user.id, tts)).outcome).toBe('reserved');
  });
});

describe('the monthly budget', () => {
  it('refuses every user once the next call would pass it, to the micro-rupee', async () => {
    const was = await monthSpent();
    const user = await newUser(database.app);
    const oneChar = spendCost('text_to_speech', 1);
    try {
      await setMonthSpent(SPEND_RULES.monthlyBudget - oneChar);
      const tts = (units: number) => ({ kind: 'text_to_speech', units }) as const;
      expect((await reserveSpend(database.app, user.id, tts(2))).outcome).toBe('monthly_budget');
      expect((await reserveSpend(database.app, user.id, tts(1))).outcome).toBe('reserved');
      expect(await monthSpent()).toBe(SPEND_RULES.monthlyBudget);
      const other = await newUser(database.app);
      expect(await reserveSpend(database.app, other.id, tts(1))).toEqual({
        outcome: 'monthly_budget',
        cost: oneChar,
      });
      expect((await readSpendStanding(database.app, other.id)).daySpent).toBe(0);
    } finally {
      await setMonthSpent(was);
    }
  });

  it('keeps counting what an erased user spent', async () => {
    const user = await newUser(database.app);
    const before = await monthSpent();
    await reserveSpend(database.app, user.id, { kind: 'speech_to_text', units: 15 });
    await database.asOwner((sql) => eraseUser(sql, user.id));
    expect(await monthSpent()).toBe(before + spendCost('speech_to_text', 15));
    const [left] = await database.asOwner(
      (sql) => sql`
        select (select count(*)::int from voxsol.spend_calls where user_id = ${user.id}) as calls,
          (select count(*)::int from voxsol.spend_daily where user_id = ${user.id}) as days
      `,
    );
    expect(left).toEqual({ calls: 0, days: 0 });
  });
});

describe('what the app role can not do', () => {
  it('can not raise a limit, reset a counter, or write or delete a record', async () => {
    const user = await newUser(database.app);
    const id = callIdOf(
      await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 5 }),
    );
    const attempts = [
      () => database.app`update voxsol.spend_daily set spent = 0 where user_id = ${user.id}`,
      () => database.app`update voxsol.spend_monthly set spent = 0`,
      () => database.app`delete from voxsol.spend_daily where user_id = ${user.id}`,
      () => database.app`delete from voxsol.spend_monthly`,
      () => database.app`delete from voxsol.spend_calls where id = ${id}`,
      () => database.app`update voxsol.spend_calls set reserved = 0 where id = ${id}`,
      () => database.app`
        insert into voxsol.spend_monthly (month, spent) values ('2099-01-01', 0)
      `,
      () => database.app`
        create or replace function voxsol.spend_daily_limit() returns bigint
        language sql as 'select 99999999999::bigint'
      `,
    ];
    for (const attempt of attempts) expect(await failureOf(attempt)).toBe('permission_denied');
  });

  it('meets a trigger even as the owner: a call is settled once and never deleted', async () => {
    const user = await newUser(database.app);
    const id = callIdOf(
      await reserveSpend(database.app, user.id, { kind: 'text_to_speech', units: 5 }),
    );
    const asOwner = (work: 'reserved' | 'delete') => () =>
      database.asOwner(async (sql) => {
        if (work === 'reserved')
          await sql`update voxsol.spend_calls set reserved = 0 where id = ${id}`;
        else await sql`delete from voxsol.spend_calls where id = ${id}`;
      });
    expect(await failureOf(asOwner('reserved'))).toBe('immutable');
    expect(await failureOf(asOwner('delete'))).toBe('immutable');
  });
});
