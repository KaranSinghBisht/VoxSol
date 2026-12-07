import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import {
  createConnection,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';

/** A throwaway certificate authority and the certificates it signs, made with the openssl command. */
export interface TestAuthority {
  readonly caPem: string;
  readonly leaf: (hostname: string) => { readonly key: string; readonly cert: string };
  readonly remove: () => void;
}

const EC = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2'];

function openssl(args: readonly string[], cwd: string): void {
  execFileSync('openssl', args, { cwd, stdio: 'ignore' });
}

export function makeAuthority(name: string): TestAuthority {
  const dir = mkdtempSync(join(tmpdir(), 'voxsol-tls-'));
  openssl(
    [
      'req',
      '-x509',
      ...EC,
      '-keyout',
      'ca.key',
      '-out',
      'ca.crt',
      '-subj',
      `/CN=${name}`,
      '-addext',
      'basicConstraints=critical,CA:TRUE',
      '-addext',
      'keyUsage=critical,keyCertSign',
    ],
    dir,
  );
  let leaves = 0;
  const leaf = (hostname: string) => {
    leaves += 1;
    const base = `leaf${String(leaves)}`;
    openssl(
      [
        'req',
        '-x509',
        ...EC,
        '-keyout',
        `${base}.key`,
        '-out',
        `${base}.crt`,
        '-subj',
        `/CN=${hostname}`,
        '-addext',
        `subjectAltName=DNS:${hostname}`,
        '-CA',
        'ca.crt',
        '-CAkey',
        'ca.key',
      ],
      dir,
    );
    return {
      key: readFileSync(join(dir, `${base}.key`), 'utf8'),
      cert: readFileSync(join(dir, `${base}.crt`), 'utf8'),
    };
  };
  return {
    caPem: readFileSync(join(dir, 'ca.crt'), 'utf8'),
    leaf,
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The 8-byte SSLRequest every Postgres client may send first. */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]);

/**
 * A Postgres front on a local TCP port, as Supabase's pooler is to the app:
 * it answers the client's SSLRequest, terminates TLS with `certificate` (or
 * refuses TLS when it is null) and passes the plain protocol on to PGlite.
 */
export async function startTlsFront(
  socketPath: string,
  certificate: { readonly key: string; readonly cert: string } | null,
): Promise<{ readonly port: number; readonly stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((client) => {
    sockets.add(client);
    client.once('data', (first) => {
      if (!first.subarray(0, 8).equals(SSL_REQUEST) || certificate === null) {
        client.end('N');
        return;
      }
      client.write('S');
      const secure = new TLSSocket(client, { isServer: true, ...certificate });
      const upstream = createConnection(socketPath);
      sockets.add(upstream);
      secure.pipe(upstream).pipe(secure);
      secure.on('error', () => upstream.destroy());
      upstream.on('error', () => secure.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const stop = async (): Promise<void> => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  };
  return { port, stop };
}
