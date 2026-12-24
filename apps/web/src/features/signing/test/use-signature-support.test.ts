import { beforeEach, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { signatureSupport } from '../signature-support';
import { useSignatureSupport } from '../use-signature-support';

vi.mock('../signature-support', () => ({ signatureSupport: vi.fn() }));
const answer = vi.mocked(signatureSupport);

beforeEach(() => {
  answer.mockReset();
});

it('says it is checking until the browser has answered, then what it answered', async () => {
  for (const [supported, word] of [
    [true, 'supported'],
    [false, 'unsupported'],
  ] as const) {
    answer.mockResolvedValue(supported);
    const hook = await runHook(useSignatureSupport, undefined);
    expect(hook.all).toEqual(['checking', word]);
  }
});

it('counts a check that failed as a browser that cannot', async () => {
  answer.mockRejectedValue(new Error('no Web Crypto'));
  expect((await runHook(useSignatureSupport, undefined)).now()).toBe('unsupported');
});

it('asks once, and lets an answer go that comes after the screen has gone', async () => {
  let settle: (supported: boolean) => void = () => undefined;
  answer.mockImplementation(() => new Promise((resolve) => (settle = resolve)));
  const hook = await runHook(useSignatureSupport, undefined);
  await hook.render(undefined);
  expect(answer).toHaveBeenCalledTimes(1);
  await hook.leave();
  await hook.act(() => {
    settle(true);
  });
  expect(new Set(hook.all)).toEqual(new Set(['checking']));
});
