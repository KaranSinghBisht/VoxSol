import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/client.ts';
import { toDbError } from '../src/errors.ts';
import { SUPABASE_ROOT_CA } from '../src/tls/supabase-ca.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { makeAuthority, startTlsFront, type TestAuthority } from './support/tls-front.ts';

/**
 * The real createDb against a local TLS front, the way the app meets
 * Supabase's pooler: it must connect only to a server whose certificate
 * chains to the given CA and names the host it dialled.
 */

let database: TestDatabase;
let ours: TestAuthority;
let rogue: TestAuthority;
const fronts: { stop: () => Promise<void> }[] = [];

beforeAll(async () => {
  database = await startTestDatabase();
  ours = makeAuthority('VoxSol Test CA');
  rogue = makeAuthority('Someone Else CA');
});

afterAll(async () => {
  await Promise.all(fronts.map((front) => front.stop()));
  ours.remove();
  rogue.remove();
  await database.stop();
});

/** Connects through a front serving `certificate`, trusting our CA, and returns how it went. */
async function connectThrough(certificate: { key: string; cert: string } | null): Promise<string> {
  const front = await startTlsFront(database.socketPath, certificate);
  fronts.push(front);
  const db = createDb(`postgresql://voxsol_app.test:pw@localhost:${String(front.port)}/postgres`, {
    caCertificate: ours.caPem,
    max: 1,
  });
  try {
    const rows = await db<{ one: number }[]>`select 1 as one`;
    return rows[0]?.one === 1 ? 'connected' : 'no answer';
  } catch (error) {
    return toDbError(error).code;
  } finally {
    await db.end({ timeout: 1 });
  }
}

describe('createDb verifies the server it connects to', () => {
  it('connects to a server whose certificate our CA signed for the host it dialled', async () => {
    expect(await connectThrough(ours.leaf('localhost'))).toBe('connected');
  });

  it('refuses a certificate from another authority', async () => {
    expect(await connectThrough(rogue.leaf('localhost'))).toBe('tls_unverified');
  });

  it('refuses a certificate our CA signed for another host', async () => {
    expect(await connectThrough(ours.leaf('elsewhere.test'))).toBe('tls_unverified');
  });

  it('refuses a server that offers no TLS at all', async () => {
    expect(await connectThrough(null)).toBe('tls_unverified');
  });

  it('refuses to start without a certificate to check against', () => {
    expect(() =>
      createDb('postgresql://u:p@localhost:5432/postgres', { caCertificate: '' }),
    ).toThrow(expect.objectContaining({ code: 'tls_ca_missing' }));
  });

  it('checks against the committed Supabase root when no other certificate is given', async () => {
    const db = createDb('postgresql://u:p@localhost:5432/postgres');
    expect(SUPABASE_ROOT_CA).not.toBeNull();
    expect(db.options.ssl).toMatchObject({ ca: SUPABASE_ROOT_CA, rejectUnauthorized: true });
    await db.end();
  });
});
