import { address, blockhash } from '@solana/kit';
import type { PlannedEffect } from '@voxsol/allowance';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import type { RawAccount } from '@voxsol/solana/observe';
import { describe, expect, it } from 'vitest';
import { en } from '../src/copy/en';
import { hi } from '../src/copy/hi';
import { homePreview } from '../src/flow/preview';
import { planEmergencyHome } from '../src/plan/exit';
import { compilePlanned } from '../src/tx/compile';
import { exactAddresses } from '../src/tx/simulate';

const MAIN = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
const WRAPPED = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const RENT = 2_039_280n;

const unwrap: PlannedEffect = { kind: 'unwrap_sol', account: WRAPPED, to: MAIN };

function holding(lamports: bigint): ReadonlyMap<typeof WRAPPED, RawAccount | null> {
  const account = { lamports, owner: SYSTEM_PROGRAM, data: new Uint8Array() };
  return new Map([[WRAPPED, account as unknown as RawAccount]]);
}

describe('the Move home preview', () => {
  it('names the wrapped SOL that comes home, even when nothing else does', () => {
    const words = homePreview([unwrap], 15_000n, holding(502_039_280n), RENT, false);
    expect(en.homeWords(words)).not.toContain('No listed money moves');
    expect(en.homeWords(words)).toContain('0.50203928 SOL from wrapped SOL');
    expect(hi.homeWords(words)).toContain('wrapped SOL से 0.50203928 SOL');
  });

  it('keeps plain SOL and wrapped SOL apart', () => {
    const effects: PlannedEffect[] = [
      unwrap,
      { kind: 'move_sol', from: WRAPPED, to: MAIN, lamports: 100_000_000n },
    ];
    const words = homePreview(effects, 15_000n, holding(502_039_280n), RENT, false);
    expect(en.homeWords(words)).toContain('0.50203928 SOL from wrapped SOL and 0.1 SOL');
  });

  it('reads the wrapped SOL account in the same snapshot the simulation starts from', async () => {
    const planned = await planEmergencyHome({
      config: WRAPPED,
      session: MAIN,
      rentClaimer: null,
      tokens: [],
      unwrapSol: true,
      closeTokenAccounts: true,
      walletLamports: 890_880n,
      rentExemptMinimum: 890_880n,
    });
    if (!planned.ok) throw new Error(planned.refusal.code);
    const compiled = await compilePlanned(planned.value, {
      blockhash: blockhash('11111111111111111111111111111111'),
      lastValidBlockHeight: 10n,
    });
    if (!compiled.ok) throw new Error(compiled.code);
    const read = exactAddresses({
      transaction: compiled.value.decoded,
      computeBudget: { unitLimit: 0, unitPrice: 0n } as never,
      wallet: MAIN,
      userTokenAccounts: [],
      config: WRAPPED,
    });
    const effect = planned.value.effects.find((item) => item.kind === 'unwrap_sol');
    expect(effect).toBeDefined();
    expect(read).toContain(effect?.account);
  });

  it('does not name wrapped SOL when none comes home', () => {
    const left: PlannedEffect = {
      kind: 'left_behind',
      items: [{ what: 'wrapped_sol', reason: 'not_asked' }],
    };
    const words = homePreview([left], 15_000n, holding(502_039_280n), RENT, true);
    expect(en.homeWords(words)).toContain('No listed money moves');
    expect(en.homeWords(words)).toContain('Wrapped SOL stays wrapped.');
  });
});
