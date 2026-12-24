import { DbError } from '@voxsol/db';
import { describe, expect, it } from 'vitest';
import type { LogValue } from '@/observability/server-log';
import { answer, ChainFault, guarded, refuse } from '../server/result';

async function run(work: () => Promise<ReturnType<typeof answer>>) {
  const logs: [string, Readonly<Record<string, LogValue>>][] = [];
  const result = await guarded(
    (event, fields = {}) => void logs.push([event, fields]),
    'plan',
    work,
  );
  return { result, logs };
}

describe('guarded: what a throw answers and logs', () => {
  it('passes an answer or a refusal through, and logs nothing', async () => {
    expect(await run(() => Promise.resolve(answer('yes')))).toEqual({
      result: { ok: true, status: 200, value: 'yes' },
      logs: [],
    });
    expect(await run(() => Promise.resolve(refuse('sol_reserve', { maxSol: '0.007' })))).toEqual({
      result: { ok: false, body: { error: 'sol_reserve', maxSol: '0.007' } },
      logs: [],
    });
  });

  it('says the chain is unavailable for the RPC, and logs its cause without its words', async () => {
    const cause = new TypeError('https://rpc.example/?key=secret');
    expect(await run(() => Promise.reject(new ChainFault(cause)))).toEqual({
      result: { ok: false, body: { error: 'chain_unavailable' } },
      logs: [['swap.chain_unavailable', { step: 'plan', error: 'TypeError' }]],
    });
  });

  it('says it is unavailable for the database and anything else', async () => {
    expect(await run(() => Promise.reject(new DbError('invalid_input')))).toEqual({
      result: { ok: false, body: { error: 'unavailable' } },
      logs: [['swap.unavailable', { step: 'plan', error: 'DbError (invalid_input)' }]],
    });
  });
});
