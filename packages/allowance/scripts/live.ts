/// <reference types="node" />
/**
 * The plan's "alert on any Swig program upgrade": reads the Swig program live
 * on mainnet, compares its executable hash and deployment slot with the ones
 * pinned in swig-live.json, and runs this package's tests against it.
 *
 *   pnpm --filter @voxsol/allowance test:live
 *
 * Keyless, read-only JSON-RPC calls to a public endpoint (SWIG_LIVE_RPC, by
 * default https://api.mainnet-beta.solana.com), with no Origin header. A
 * timeout, a rate limit or a server error is retried a few times with a
 * pause. Exit codes:
 *   0  the program is the pinned one and the tests pass
 *   1  the program changed, or a test failed against it (both run)
 *   2  the program could not be read, even after retries: nothing is known
 * In GitHub Actions the outcome is also written to the job summary. When
 * Swig upgrades, review the change, rerun, and update swig-live.json in the
 * same commit as any test changes.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as z from 'zod';

const RPC = process.env.SWIG_LIVE_RPC ?? 'https://api.mainnet-beta.solana.com';
const TIMEOUT_MS = 20_000;
/** Pauses before each retry of a transient failure. */
const RETRY_PAUSES_MS = [5_000, 15_000, 30_000];
/** The upgradeable loader's header on program data: tag u32, slot u64, authority option. */
const HEADER_LENGTH = 45;

const Pinned = z.object({
  programId: z.string(),
  programData: z.string(),
  executableHash: z.string().regex(/^[0-9a-f]{64}$/),
  deploySlot: z.number().int().nonnegative(),
});

const ProgramAccount = z.object({
  result: z.object({
    value: z.object({
      data: z.object({ parsed: z.object({ info: z.object({ programData: z.string() }) }) }),
    }),
  }),
});

const ProgramData = z.object({
  result: z.object({
    context: z.object({ slot: z.number() }),
    value: z.object({ data: z.tuple([z.string(), z.literal('base64')]) }),
  }),
});

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

function summary(lines: readonly string[]): void {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (path !== undefined && path !== '') {
    appendFileSync(path, `${lines.join('\n')}\n`);
  }
}

/** A failure worth retrying: the endpoint is busy or down, not wrong. */
class Transient extends Error {}

async function rpcOnce(method: string, params: unknown[]): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Transient(`${method}: no response`);
  }
  if (response.status === 429 || response.status >= 500) {
    throw new Transient(`${method}: HTTP ${String(response.status)}`);
  }
  if (!response.ok) {
    throw new Error(`${method}: HTTP ${String(response.status)}`);
  }
  const body: unknown = await response.json();
  if (typeof body === 'object' && body !== null && 'error' in body) {
    throw new Transient(`${method}: the RPC returned an error`);
  }
  return body;
}

async function rpc(method: string, params: unknown[]): Promise<unknown> {
  for (const pause of [...RETRY_PAUSES_MS, null]) {
    try {
      return await rpcOnce(method, params);
    } catch (error) {
      if (!(error instanceof Transient) || pause === null) {
        throw error;
      }
      print(`${error.message}; retrying in ${String(pause / 1_000)} s`);
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  throw new Error('unreachable');
}

interface Live {
  readonly programData: string;
  readonly executableHash: string;
  readonly deploySlot: number;
  readonly readAtSlot: number;
  readonly binary: Buffer;
}

async function readLive(programId: string): Promise<Live> {
  const program = ProgramAccount.parse(
    await rpc('getAccountInfo', [programId, { encoding: 'jsonParsed' }]),
  );
  const programData = program.result.value.data.parsed.info.programData;
  const data = ProgramData.parse(
    await rpc('getAccountInfo', [programData, { encoding: 'base64' }]),
  );
  const raw = Buffer.from(data.result.value.data[0], 'base64');
  if (raw.length <= HEADER_LENGTH || raw.readUInt32LE(0) !== 3) {
    throw new Error('Not an upgradeable program data account');
  }
  const binary = raw.subarray(HEADER_LENGTH);
  let end = binary.length;
  while (end > 0 && binary[end - 1] === 0) {
    end -= 1;
  }
  return {
    programData,
    executableHash: createHash('sha256').update(binary.subarray(0, end)).digest('hex'),
    deploySlot: Number(raw.readBigUInt64LE(4)),
    readAtSlot: data.result.context.slot,
    binary,
  };
}

function runTests(binaryPath: string): boolean {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, VOXSOL_SWIG_SO: binaryPath },
    stdio: 'inherit',
  });
  return result.status === 0;
}

function report(live: Live, pinned: z.infer<typeof Pinned>, passed: boolean): number {
  const unchanged =
    live.programData === pinned.programData &&
    live.executableHash === pinned.executableHash &&
    live.deploySlot === pinned.deploySlot;
  const lines = [
    '### Swig live program',
    unchanged
      ? '- Program: **unchanged** since pinned.'
      : '- Program: **CHANGED**. Swig upgraded or extended it. Keep the AI paused until this is reviewed.',
    passed
      ? '- Tests: **pass** against the live program.'
      : '- Tests: **FAIL** against the live program. Keep the AI paused.',
    `- Executable hash \`${live.executableHash}\` (pinned \`${pinned.executableHash}\`)`,
    `- Deployment slot ${String(live.deploySlot)} (pinned ${String(pinned.deploySlot)}), read at slot ${String(live.readAtSlot)}`,
  ];
  lines.forEach((line) => {
    print(line);
  });
  summary(lines);
  return unchanged && passed ? 0 : 1;
}

async function main(): Promise<number> {
  const pinnedPath = new URL('../swig-live.json', import.meta.url);
  const pinned = Pinned.parse(JSON.parse(readFileSync(pinnedPath, 'utf8')));
  const live = await readLive(pinned.programId);
  const path = join(mkdtempSync(join(tmpdir(), 'swig-live-')), 'swig.so');
  writeFileSync(path, live.binary);
  return report(live, pinned, runTests(path));
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const reason = error instanceof Error ? error.message : 'unknown error';
    const lines = [
      '### Swig live program',
      `- **Could not read** the live program (${reason}). Nothing is known about an upgrade; rerun later.`,
    ];
    lines.forEach((line) => {
      print(line);
    });
    summary(lines);
    process.exitCode = 2;
  },
);
