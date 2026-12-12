import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ID_DOMAIN } from '@voxsol/allowance';
import { TOKENS } from '@voxsol/intents/tokens';
import {
  ALLOWANCE_TOKENS,
  SWIG_DEPLOY_SLOT,
  SWIG_PROGRAM_DATA,
  UPGRADEABLE_LOADER,
} from '../constants';

/**
 * The pin constants are copied from packages/allowance/swig-live.json, the
 * file the daily job pins to the live Swig build. A drift between the two
 * means someone changed one without the other; this test fails so the pin
 * can never silently point at a different program than the tests ran.
 */

interface SwigLive {
  readonly programData: string;
  readonly deploySlot: number;
}

function swigLive(): SwigLive {
  const path = fileURLToPath(
    new URL('../../../../../../packages/allowance/swig-live.json', import.meta.url),
  );
  return JSON.parse(readFileSync(path, 'utf8')) as SwigLive;
}

describe('the compiled pin constants', () => {
  it('match swig-live.json, the program data account and the deployment slot', () => {
    const live = swigLive();
    expect(SWIG_PROGRAM_DATA).toBe(live.programData);
    expect(SWIG_DEPLOY_SLOT).toBe(BigInt(live.deploySlot));
  });

  it('holds the upgradeable loader address and the id domain bytes', () => {
    expect(UPGRADEABLE_LOADER).toBe('BPFLoaderUpgradeab1e11111111111111111111111');
    expect(new TextDecoder().decode(ID_DOMAIN)).toBe('voxsol:allowance:v1');
  });

  it('lists SOL, USDC and USDT with the registry mint and decimals', () => {
    expect(ALLOWANCE_TOKENS.map((token) => token.symbol)).toEqual(['SOL', 'USDC', 'USDT']);
    expect(ALLOWANCE_TOKENS.map((token) => token.mint)).toEqual([
      'So11111111111111111111111111111111111111112',
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    ]);
    for (const token of ALLOWANCE_TOKENS) {
      expect(token.mint).toBe(TOKENS[token.symbol].mint);
      expect(token.decimals).toBe(TOKENS[token.symbol].decimals);
    }
  });
});
