import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendTranscript } from '../src/audit/audit-log.ts';
import { createAgentRequest } from '../src/agent-requests/create.ts';
import { pauseAgentRequests } from '../src/agent-requests/pause.ts';
import type { Tx } from '../src/client.ts';
import { saveIdempotentAnswer } from '../src/idempotency/idempotency.ts';
import { createInvite, redeemInvite } from '../src/invites/invites.ts';
import { recordLedgerEntry } from '../src/ledger/ledger.ts';
import { oauthStore } from '../src/oauth/oauth-store.ts';
import { recordIssuedTransaction } from '../src/proposals/issued.ts';
import { createProposal } from '../src/proposals/proposals.ts';
import { saveSwapSearch } from '../src/proposals/swap-search.ts';
import { reserveSpend } from '../src/spend/spend.ts';
import { eraseUser } from '../src/users/erase.ts';
import { recordFirstUse } from '../src/users/first-use.ts';
import type { User } from '../src/users/user-row.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { newContact, newUser, signature, SOL_MINT, swapProposal } from './support/fixtures.ts';

const CLIENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const RESOURCE = 'https://voxsol.app/mcp';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/** Tables that hold nobody's rows. Erasure must not empty them. */
const PRESERVED = ['app_logs', 'invites', 'sanctions_list', 'schema_migrations', 'spend_monthly'];

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function digest(label: string): string {
  return createHash('sha256').update(label).digest('hex');
}

function secret(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

/** Tables that can hold a user's rows, read from pg_catalog, not from a list in this file. */
async function userTables(): Promise<string[]> {
  const rows = await database.asOwner(
    (sql) => sql<{ name: string }[]>`
      with recursive reached as (
        select child.oid
        from pg_class child
        join pg_namespace ns on ns.oid = child.relnamespace
        where ns.nspname = 'voxsol' and child.relname = 'users' and child.relkind = 'r'
        union
        select next.oid
        from reached parent
        join pg_constraint fk on fk.confrelid = parent.oid and fk.contype = 'f'
        join pg_class next on next.oid = fk.conrelid
        join pg_namespace next_ns on next_ns.oid = next.relnamespace
        where next_ns.nspname = 'voxsol' and next.relkind = 'r'
      )
      select child.relname as name
      from reached
      join pg_class child on child.oid = reached.oid
      union
      select child.relname as name
      from pg_class child
      join pg_namespace ns on ns.oid = child.relnamespace
      join pg_attribute column_name
        on column_name.attrelid = child.oid
        and column_name.attname = 'user_id'
        and not column_name.attisdropped
      where ns.nspname = 'voxsol' and child.relkind = 'r'
      order by 1
    `,
  );
  return rows.map((row) => row.name);
}

async function columnsOf(sql: Tx, table: string): Promise<string[]> {
  const rows = await sql<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = 'voxsol' and table_name = ${table}
  `;
  return rows.map((row) => row.column_name);
}

async function countWhere(sql: Tx, table: string, column: string, userId: string): Promise<number> {
  const [row] = await sql<{ n: string }[]>`
    select count(*)::text as n from voxsol.${sql(table)}
    where ${sql(column)} = ${userId}::uuid
  `;
  return Number(row?.n ?? 0);
}

/** A row with no user_id of its own, counted through the parent it points at. */
async function countThroughParent(sql: Tx, table: string, userId: string): Promise<number> {
  const links = await sql<{ parent: string; child_col: string; parent_col: string }[]>`
    select parent.relname as parent,
           child_att.attname as child_col,
           parent_att.attname as parent_col
    from pg_constraint fk
    join pg_class child on child.oid = fk.conrelid
    join pg_namespace ns on ns.oid = child.relnamespace
    join pg_class parent on parent.oid = fk.confrelid
    join lateral unnest(fk.conkey) with ordinality as ck(attnum, ord) on true
    join lateral unnest(fk.confkey) with ordinality as pk(attnum, ord) on pk.ord = ck.ord
    join pg_attribute child_att
      on child_att.attrelid = child.oid and child_att.attnum = ck.attnum
    join pg_attribute parent_att
      on parent_att.attrelid = parent.oid and parent_att.attnum = pk.attnum
    where fk.contype = 'f' and ns.nspname = 'voxsol' and child.relname = ${table}
  `;
  for (const link of links) {
    const parentColumns = await columnsOf(sql, link.parent);
    const parentColumn = parentColumns.includes('user_id')
      ? 'user_id'
      : link.parent === 'users'
        ? 'id'
        : null;
    if (parentColumn === null) continue;
    const [row] = await sql<{ n: string }[]>`
      select count(*)::text as n
      from voxsol.${sql(table)} child
      join voxsol.${sql(link.parent)} parent
        on child.${sql(link.child_col)} = parent.${sql(link.parent_col)}
      where parent.${sql(parentColumn)} = ${userId}::uuid
    `;
    return Number(row?.n ?? 0);
  }
  throw new Error(`${table} has no path back to a user`);
}

async function rowsFor(table: string, userId: string): Promise<number> {
  return database.asOwner(async (sql) => {
    if (table === 'users') return countWhere(sql, table, 'id', userId);
    const columns = await columnsOf(sql, table);
    if (columns.includes('user_id')) return countWhere(sql, table, 'user_id', userId);
    return countThroughParent(sql, table, userId);
  });
}

async function countsFor(
  userId: string,
  tables: readonly string[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of tables) counts[table] = await rowsFor(table, userId);
  return counts;
}

async function totalRows(table: string): Promise<number> {
  return database.asOwner(async (sql) => {
    const [row] = await sql<{ n: string }[]>`
      select count(*)::text as n from voxsol.${sql(table)}
    `;
    return Number(row?.n ?? 0);
  });
}

async function monthSpent(): Promise<string> {
  const [row] = await database.asOwner(
    (sql) => sql<{ spent: string }[]>`
      select coalesce(sum(spent), 0)::text as spent from voxsol.spend_monthly
    `,
  );
  return row?.spent ?? '0';
}

async function connect(userId: string): Promise<string> {
  const store = oauthStore(database.app);
  const code = secret();
  const grant = await store.createGrant(
    {
      userId,
      clientId: CLIENT,
      clientName: 'Claude',
      redirectUri: REDIRECT,
      scopes: ['read', 'propose'],
      resource: RESOURCE,
      lifetimeSeconds: 90 * 24 * 3600,
    },
    { hash: code, redirectUri: REDIRECT, codeChallenge: CHALLENGE, lifetimeSeconds: 60 },
  );
  expect(await store.redeemCode(code)).toMatchObject({ status: 'ok' });
  expect(
    await store.saveTokens(grant.id, [
      { hash: secret(), kind: 'access', lifetimeSeconds: 600 },
      { hash: secret(), kind: 'refresh', lifetimeSeconds: 30 * 24 * 3600 },
    ]),
  ).toBe(true);
  expect(
    await store.savePendingRequest(
      secret(),
      {
        clientId: CLIENT,
        clientName: 'Claude',
        redirectUri: REDIRECT,
        state: 'state',
        codeChallenge: CHALLENGE,
        resource: RESOURCE,
        offered: ['read'],
        downgraded: false,
      },
      userId,
      60,
    ),
  ).toBe('saved');
  return grant.id;
}

async function seedMoney(user: User, proposalId: string): Promise<void> {
  await recordIssuedTransaction(database.app, user.id, proposalId, {
    messageHash: digest(`${user.id}:issued`),
    lastValidBlockHeight: '100',
    networkFee: '5000',
    accountDeposit: '0',
    orderRequestId: `order-${user.id}`,
    minOutputAmount: '1',
  });
  await saveSwapSearch(database.app, user.id, proposalId, {
    upperSlot: '400',
    examined: 1,
    before: null,
  });
  await recordLedgerEntry(database.app, user.id, {
    signature: signature(`receive:${user.id}`),
    kind: 'receive',
    proposalId: null,
    status: 'finalized',
    finalizedSlot: '1',
    feeLamports: null,
    valuation: null,
    movements: [{ direction: 'in', mint: SOL_MINT, amount: '1', usdPrice: null, fiatValue: null }],
  });
}

/** One row in every user-scoped table, through the same functions the app uses. */
async function seedUser(): Promise<User> {
  const user = await newUser(database.app);
  const wallet = user.walletAddress;
  if (wallet === null) throw new Error('expected a wallet');
  await recordFirstUse(database.app, user.id, {
    wallet,
    termsVersion: '2026-12-02',
    privacyVersion: '2026-12-02',
    signedAt: new Date('2026-12-07T10:00:00.000Z'),
    signature: signature(`first:${user.id}`),
  });
  await saveIdempotentAnswer(
    database.app,
    user.id,
    { key: randomUUID(), route: 'account.seed', requestHash: digest(`${user.id}:idem`) },
    { status: 200, body: {} },
  );
  const invite = await createInvite(database.app, {
    note: 'friend',
    maxUses: 1,
    expiresAt: new Date('2999-01-01T00:00:00.000Z'),
  });
  await redeemInvite(database.app, user.id, invite.code);
  await newContact(database.app, user, 'Mom');
  const proposal = await createProposal(database.app, user.id, swapProposal());
  await seedMoney(user, proposal.id);
  await appendTranscript(database.app, user.id, {
    proposalId: null,
    text: 'hello',
    language: 'en',
    source: 'chat',
  });
  const grantId = await connect(user.id);
  await createAgentRequest(database.app, user.id, {
    kind: 'swap',
    from: 'USDC',
    to: 'SOL',
    amount: '10',
    unit: 'token',
    grantId,
    clientName: 'Claude',
  });
  await pauseAgentRequests(database.app, user.id, 'user');
  const reserved = await reserveSpend(database.app, user.id, { kind: 'speech_to_text', units: 1 });
  expect(reserved.outcome).toBe('reserved');
  return user;
}

describe('erase_user against the database catalogue', () => {
  it('empties every user table for one user and leaves the other user and the shared tables', async () => {
    const tables = await userTables();
    for (const name of [
      'users',
      'agent_requests',
      'agent_pauses',
      'spend_daily',
      'spend_calls',
      'oauth_codes',
      'oauth_tokens',
      'swap_searches',
      'first_use_statements',
      'idempotency_keys',
    ]) {
      expect(tables, name).toContain(name);
    }
    for (const name of PRESERVED) expect(tables, name).not.toContain(name);
    const kept = await seedUser();
    const gone = await seedUser();
    const beforeKept = await countsFor(kept.id, tables);
    const beforeGone = await countsFor(gone.id, tables);
    const empty = Object.entries(beforeGone)
      .filter(([, count]) => count < 1)
      .map(([name]) => name);
    expect(empty, 'seed missed a catalogue table').toEqual([]);
    expect(Object.values(beforeKept).every((count) => count >= 1)).toBe(true);
    const preserved = Object.fromEntries(
      await Promise.all(PRESERVED.map(async (name) => [name, await totalRows(name)] as const)),
    );
    const spent = await monthSpent();
    expect(Number(spent)).toBeGreaterThan(0);
    await database.asOwner((sql) => eraseUser(sql, gone.id));
    const afterGone = await countsFor(gone.id, tables);
    const afterKept = await countsFor(kept.id, tables);
    expect(afterGone).toEqual(Object.fromEntries(tables.map((name) => [name, 0])));
    expect(afterKept).toEqual(beforeKept);
    expect(await monthSpent()).toBe(spent);
    for (const name of PRESERVED) expect(await totalRows(name), name).toBe(preserved[name]);
  });
});
