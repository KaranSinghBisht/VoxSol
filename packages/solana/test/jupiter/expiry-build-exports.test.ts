import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildQuery, BuildResponse, summarizeBuild } from '../../src/jupiter/build';
import { JupiterError, parseShape } from '../../src/jupiter/errors';
import { orderExpiry, parseExpireAt } from '../../src/jupiter/order-expiry';
import { blocksLeft, msLeftOnQuote } from '../../src/jupiter/timing';
import { SOL, SOL_TO_USDC, TAKER, USDC } from './fixtures';
import { placeholderAddress } from './helpers';

const NOW = Date.UTC(2026, 11, 7, 6, 0, 0);

describe('parseExpireAt', () => {
  it('reads Unix seconds, Unix milliseconds and ISO 8601 as the same instant', () => {
    expect(parseExpireAt(String(NOW / 1000 + 35))).toBe(NOW + 35_000);
    expect(parseExpireAt(String(NOW + 35_000))).toBe(NOW + 35_000);
    expect(parseExpireAt(new Date(NOW + 35_000).toISOString())).toBe(NOW + 35_000);
  });

  it('refuses anything else', () => {
    for (const value of ['', 'soon', '35s', '2026-12-07', '1.5e12']) {
      expect(parseExpireAt(value)).toBeNull();
    }
  });
});

describe('orderExpiry', () => {
  it('refuses an RFQ expiry far from now, which means the unit was misread', () => {
    const tooFar = String(NOW + 11 * 60_000);
    expect(() => orderExpiry({ router: 'jupiterz', expireAt: tooFar }, NOW)).toThrow(JupiterError);
  });

  it('needs a block height on aggregator routes', () => {
    expect(() => orderExpiry({ router: 'metis' }, NOW)).toThrow('no last valid block height');
  });

  it('counts time left on an RFQ quote and blocks left on any order with a height', () => {
    const rfq = orderExpiry({ router: 'jupiterz', expireAt: String(NOW + 35_000) }, NOW);
    expect(msLeftOnQuote(rfq, NOW + 20_000)).toBe(15_000);
    const routed = orderExpiry({ router: 'metis', lastValidBlockHeight: 1_000n }, NOW);
    expect(msLeftOnQuote(routed, NOW)).toBeNull();
    expect(blocksLeft(routed, 960n)).toBe(40n);
    expect(blocksLeft(rfq, 960n)).toBeNull();
  });
});

const PROGRAM = placeholderAddress(40);
const instruction = (data = 'AQID') => ({
  programId: PROGRAM,
  accounts: [{ pubkey: TAKER, isWritable: true, isSigner: true }],
  data,
});

const BUILD = {
  inputMint: SOL,
  outputMint: USDC,
  inAmount: '1000000000',
  outAmount: '73190000',
  otherAmountThreshold: '72824050',
  swapMode: 'ExactIn',
  slippageBps: 50,
  priceImpactPct: '0.0001',
  routePlan: [{ swapInfo: { label: 'Raydium CLMM' }, percent: 100, bps: 10000 }],
  computeBudgetInstructions: [instruction('AwAAAAAAAAAA')],
  setupInstructions: [],
  swapInstruction: instruction(),
  cleanupInstruction: null,
  otherInstructions: [],
  tipInstruction: null,
  addressesByLookupTableAddress: { [placeholderAddress(41)]: [placeholderAddress(42)] },
  transactionVersion: 0,
  blockhashWithMetadata: {
    blockhash: new Array<number>(32).fill(5),
    lastValidBlockHeight: 389122417,
    fetchedAt: { secs_since_epoch: NOW / 1000, nanos_since_epoch: 0 },
  },
};

describe('build', () => {
  it('sends only the pair, amount, taker and the options VoxSol allows', () => {
    const query = new URLSearchParams(
      buildQuery({ ...SOL_TO_USDC, slippageBps: 'rtse', maxAccounts: 33, wrapAndUnwrapSol: false }),
    );
    expect([...query.keys()].sort()).toEqual([
      'amount',
      'inputMint',
      'maxAccounts',
      'outputMint',
      'slippageBps',
      'taker',
      'wrapAndUnwrapSol',
    ]);
    expect(query.get('slippageBps')).toBe('rtse');
    expect(query.get('wrapAndUnwrapSol')).toBe('false');
  });

  it('refuses options outside their ranges, and slippage above the 300 bps cap', () => {
    expect(() => buildQuery({ ...SOL_TO_USDC, maxAccounts: 65 })).toThrow(JupiterError);
    expect(() => buildQuery({ ...SOL_TO_USDC, slippageBps: 301 })).toThrow('slippage outside');
    expect(() => buildQuery({ ...SOL_TO_USDC, slippageBps: 2.5 })).toThrow('slippage outside');
    expect(
      new URLSearchParams(buildQuery({ ...SOL_TO_USDC, slippageBps: 300 })).get('slippageBps'),
    ).toBe('300');
  });

  it('returns Metis instructions, lookup tables and the blockhash', () => {
    const build = summarizeBuild(parseShape(BuildResponse, BUILD), SOL_TO_USDC, NOW);
    expect(build.engine).toBe('Metis');
    expect(build.output.minimum).toBe(72_824_050n);
    expect(build.instructions.swap.data).toEqual(Uint8Array.from([1, 2, 3]));
    expect(build.instructions.swap.accounts[0]).toEqual({
      address: TAKER,
      isSigner: true,
      isWritable: true,
    });
    expect(build.blockhash.lastValidBlockHeight).toBe(389_122_417n);
    expect(build.blockhash.bytes).toHaveLength(32);
  });

  it('refuses a tip instruction nobody asked for', () => {
    const tipped = { ...BUILD, tipInstruction: instruction() };
    expect(() => summarizeBuild(parseShape(BuildResponse, tipped), SOL_TO_USDC, NOW)).toThrow(
      'tip_present',
    );
  });

  it('refuses a mint outside the beta list', () => {
    const foreign = { ...BUILD, outputMint: placeholderAddress(9) };
    expect(() => summarizeBuild(parseShape(BuildResponse, foreign), SOL_TO_USDC, NOW)).toThrow(
      'mint_not_allowed',
    );
  });
});

/**
 * Resolves a specifier the way Node does from this package, with or without
 * the "browser" condition that bundlers use for client code. Returns the
 * resolved path, or the error code.
 */
function resolveAs(specifier: string, browser: boolean): string {
  const script = `try { process.stdout.write(import.meta.resolve(${JSON.stringify(specifier)})) } catch (e) { process.stdout.write('error ' + e.code) }`;
  const conditions = browser ? ['--conditions=browser'] : [];
  const result = spawnSync(process.execPath, [...conditions, '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
  });
  return result.stdout;
}

describe('package exports', () => {
  it('resolves @voxsol/solana/jupiter for server code and refuses it under "browser"', () => {
    expect(resolveAs('@voxsol/solana/jupiter', false)).toMatch(/\/src\/jupiter\/index\.ts$/);
    expect(resolveAs('@voxsol/solana/jupiter', true)).toBe('error ERR_PACKAGE_PATH_NOT_EXPORTED');
  });

  it('lets a browser import the timing helpers, which import nothing', () => {
    expect(resolveAs('@voxsol/solana/jupiter/timing', true)).toMatch(/\/src\/jupiter\/timing\.ts$/);
    const source = readFileSync(new URL('../../src/jupiter/timing.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*(import|export \*|export \{[^}]*\} from)\b/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });
});
