import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../src/audit/audit-log.ts';
import { toDbError } from '../src/errors.ts';
import { pruneOAuth, revokeAllOAuthGrants } from '../src/oauth/oauth-apps.ts';
import { oauthStore } from '../src/oauth/oauth-store.ts';
import { eraseUser } from '../src/users/erase.ts';
import { requestAccountDeletion } from '../src/users/deletion.ts';
import { ageOAuth } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { expectDbError, newUser } from './support/fixtures.ts';
import { describeStoreContract } from './support/oauth-contract.ts';
import {
  approvedGrant,
  connectedGrant,
  grantOf,
  randomHash,
  REQUEST,
  type StoreUnderTest,
} from './support/oauth-contract-support.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

function subject(): StoreUnderTest {
  return {
    store: oauthStore(database.app),
    advance: (seconds) => ageOAuth(database, seconds),
    newUser: async () => (await newUser(database.app)).id,
  };
}

describeStoreContract('Postgres (oauthStore, PGlite)', () => Promise.resolve(subject()));

async function failure(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('the OAuth tables, as the app role', () => {
  it('can write no time column: the database stamps every one', async () => {
    const { grant } = await approvedGrant(subject(), (await newUser(database.app)).id);
    const app = database.app;
    const attempts = [
      () => app`update voxsol.oauth_grants set revoked_at = now() where id = ${grant.id}`,
      () => app`update voxsol.oauth_grants set last_used_at = now() where id = ${grant.id}`,
      () => app`update voxsol.oauth_grants set connected_at = now() where id = ${grant.id}`,
      () => app`update voxsol.oauth_grants set expires_at = now() where id = ${grant.id}`,
      () => app`update voxsol.oauth_codes set expires_at = now() where grant_id = ${grant.id}`,
    ];
    for (const attempt of attempts) expect(await failure(attempt)).toBe('permission_denied');
    const insert = () => app`
      insert into voxsol.oauth_tokens (token_hash, grant_id, kind, lifetime_seconds, expires_at)
      values (${randomHash()}, ${grant.id}, 'access', 600, now() + interval '1 year')
    `;
    expect(await failure(insert)).toBe('permission_denied');
  });

  it('bounds every lifetime: 90 days a grant, an hour an access token, 10 minutes a code', async () => {
    const store = oauthStore(database.app);
    const userId = (await newUser(database.app)).id;
    const longGrant = { ...grantOf(userId), lifetimeSeconds: 90 * 24 * 3600 + 1 };
    await expectDbError(
      store.createGrant(longGrant, {
        hash: randomHash(),
        redirectUri: REQUEST.redirectUri,
        codeChallenge: REQUEST.codeChallenge,
        lifetimeSeconds: 60,
      }),
      'invalid_input',
    );
    const { grant } = await approvedGrant(subject(), userId);
    const direct = (kind: string, lifetime: number) => () =>
      database.app`
        insert into voxsol.oauth_tokens (token_hash, grant_id, kind, lifetime_seconds)
        values (${randomHash()}, ${grant.id}, ${kind}, ${lifetime})
      `;
    expect(await failure(direct('access', 3601))).toBe('invalid_input');
    expect(await failure(direct('refresh', 30 * 24 * 3600 + 1))).toBe('invalid_input');
    expect(await failure(direct('refresh', 30 * 24 * 3600))).toBe('succeeded');
    const longGrantRow = () => database.app`
      insert into voxsol.oauth_grants (
        user_id, client_id, client_name, redirect_uri, scopes, resource, lifetime_seconds
      ) values (
        ${userId}, ${REQUEST.clientId}, 'Claude', ${REQUEST.redirectUri}, array['read'],
        ${REQUEST.resource}, ${90 * 24 * 3600 + 1}
      )
    `;
    expect(await failure(longGrantRow)).toBe('invalid_input');
    const rows = await database.app<{ days: number }[]>`
      select extract(epoch from expires_at - created_at)::int / 86400 as days
      from voxsol.oauth_grants where id = ${grant.id}
    `;
    expect(rows[0]?.days).toBe(90);
  });

  it('moves rows forward only: a used code, a retired token and a revoked grant stay so', async () => {
    const store = oauthStore(database.app);
    const userId = (await newUser(database.app)).id;
    const { grant, tokens, code } = await connectedGrant(subject(), userId);
    await store.rotateRefreshToken(tokens.refresh, grant.clientId, [
      { hash: randomHash(), kind: 'refresh', lifetimeSeconds: 60 },
    ]);
    await store.revokeGrantForUser(userId, grant.id);
    const app = database.app;
    expect(
      await failure(
        () => app`update voxsol.oauth_codes set used = false where code_hash = ${code}`,
      ),
    ).toBe('immutable');
    expect(
      await failure(
        () =>
          app`update voxsol.oauth_tokens set retired = false where token_hash = ${tokens.refresh}`,
      ),
    ).toBe('immutable');
    expect(
      await failure(
        () => app`update voxsol.oauth_grants set revoked_by = 'client' where id = ${grant.id}`,
      ),
    ).toBe('invalid_transition');
  });

  it('writes each audit entry in the change’s own transaction: no entry, no change', async () => {
    const store = oauthStore(database.app);
    const userId = (await newUser(database.app)).id;
    const { grant, tokens } = await connectedGrant(subject(), userId);
    await database.asOwner(
      (sql) => sql`
        alter table voxsol.audit_log add constraint no_revokes_now
          check (kind <> 'mcp_revoke') not valid
      `,
    );
    try {
      await expectDbError(store.revokeGrantForUser(userId, grant.id), 'invalid_input');
    } finally {
      await database.asOwner(
        (sql) => sql`alter table voxsol.audit_log drop constraint no_revokes_now`,
      );
    }
    expect(await store.findAccessToken(tokens.access)).not.toBeNull();
    expect(await store.revokeGrantForUser(userId, grant.id)).toBe(true);
    expect(await verifyAuditChain(database.app, userId)).toMatchObject({ ok: true, length: 2 });
  });
});

describe('waiting requests', () => {
  it('are written only with their user, who can never be changed, and decided once', async () => {
    const store = oauthStore(database.app);
    const [owner, other] = [await newUser(database.app), await newUser(database.app)];
    const hash = randomHash();
    await store.savePendingRequest(hash, REQUEST, owner.id, 600);
    const app = database.app;
    const moveTo = () =>
      app`update voxsol.oauth_requests set user_id = ${other.id} where handle_hash = ${hash}`;
    expect(await failure(moveTo)).toBe('permission_denied');
    const ownerless = () => app`
      insert into voxsol.oauth_requests (
        handle_hash, client_id, client_name, redirect_uri, code_challenge, resource, offered,
        downgraded, lifetime_seconds
      ) values (
        ${randomHash()}, ${REQUEST.clientId}, 'Claude', ${REQUEST.redirectUri},
        ${REQUEST.codeChallenge}, ${REQUEST.resource}, array['read'], false, 600
      )
    `;
    expect(await failure(ownerless)).toBe('invalid_input');
    await store.takePendingRequest(hash, owner.id);
    const undecide = () =>
      app`update voxsol.oauth_requests set taken = false where handle_hash = ${hash}`;
    expect(await failure(undecide)).toBe('immutable');
  });
});

describe('ending every connection at once', () => {
  it('is the owner’s alone, and audits each connection it ends', async () => {
    const run = subject();
    const userId = (await newUser(database.app)).id;
    const { grant, tokens } = await connectedGrant(run, userId);
    await expectDbError(revokeAllOAuthGrants(database.app), 'permission_denied');
    expect(await run.store.findAccessToken(tokens.access)).not.toBeNull();
    expect(await database.asOwner((sql) => revokeAllOAuthGrants(sql))).toBeGreaterThanOrEqual(1);
    expect(await run.store.findAccessToken(tokens.access)).toBeNull();
    const [latest] = await run.store.listConnectionEvents(userId, 1);
    expect(latest).toMatchObject({ kind: 'revoked', by: 'operator', grantId: grant.id });
    expect(await verifyAuditChain(database.app, userId)).toMatchObject({ ok: true, length: 2 });
    expect(await database.asOwner((sql) => revokeAllOAuthGrants(sql))).toBe(0);
  });
});

describe('pruning', () => {
  it('deletes only what nobody can use: dead requests, old revoked grants, stale approvals, expired tokens', async () => {
    const run = subject();
    const userId = (await newUser(database.app)).id;
    const live = await connectedGrant(run, userId);
    const gone = await connectedGrant(run, (await newUser(database.app)).id);
    await run.store.revokeGrantForUser(gone.grant.userId, gone.grant.id);
    const stale = await approvedGrant(run, (await newUser(database.app)).id);
    // 31 days: both of the live grant's tokens have expired, the grant (90 days) has not.
    await ageOAuth(database, 31 * 24 * 3600);
    expect(await pruneOAuth(database.app)).toBeGreaterThanOrEqual(4);
    const left = await database.asOwner(
      (sql) => sql<{ id: string }[]>`
        select id from voxsol.oauth_grants where id in (${live.grant.id}, ${gone.grant.id}, ${stale.grant.id})
      `,
    );
    expect(left.map((row) => row.id)).toEqual([live.grant.id]);
    const tokens = await database.asOwner(
      (sql) => sql`select 1 from voxsol.oauth_tokens where grant_id = ${live.grant.id}`,
    );
    expect(tokens).toHaveLength(0);
  });
});

describe('a grant while the account is being deleted', () => {
  it('is refused by the function that writes it, and no grant is stored', async () => {
    const user = await newUser(database.app);
    await requestAccountDeletion(database.app, user.id);
    expect(await failure(() => approvedGrant(subject(), user.id))).toBe('deletion_requested');
    const rows = await database.app<{ id: string }[]>`
      select id from voxsol.oauth_grants where user_id = ${user.id}::uuid
    `;
    expect(rows).toEqual([]);
  });
});

describe('erasing a user', () => {
  it('removes their requests, grants, codes and tokens with them', async () => {
    const run = subject();
    const userId = (await newUser(database.app)).id;
    const hash = randomHash();
    await run.store.savePendingRequest(hash, REQUEST, userId, 600);
    const { grant } = await connectedGrant(run, userId);
    await database.asOwner((sql) => eraseUser(sql, userId));
    const rows = await database.asOwner(
      (sql) => sql<{ n: number }[]>`
        select (select count(*) from voxsol.oauth_requests where handle_hash = ${hash})
          + (select count(*) from voxsol.oauth_grants where id = ${grant.id})
          + (select count(*) from voxsol.oauth_tokens where grant_id = ${grant.id})
          + (select count(*) from voxsol.oauth_codes where grant_id = ${grant.id}) as n
      `,
    );
    expect(Number(rows[0]?.n)).toBe(0);
  });
});
