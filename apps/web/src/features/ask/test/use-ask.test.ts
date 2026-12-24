import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { useAsk } from '../use-ask';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

let asked: Asked[];
beforeEach(() => {
  asked = fakeServer();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const box = (names: readonly string[] = ['Mummy'], ready = true) =>
  runHook((book: { names: readonly string[]; ready: boolean }) => useAsk(book.names, book.ready), {
    names,
    ready,
  });

/** Words the rules make nothing of, and a payment the model reads in them. */
const VAGUE = 'could you shoot Mummy twenty dollars please';
const PAYMENT = {
  type: 'send',
  contact: 'mummy',
  token: 'USDC',
  amount: { value: '20', unit: 'usd' },
};

describe('useAsk', () => {
  it('answers plain words at once by its own rules, asking no model', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().setText('send 5 USDC to Mummy');
    });
    expect(hook.now()).toMatchObject({ text: 'send 5 USDC to Mummy', state: { phase: 'idle' } });
    await hook.act(() => {
      hook.now().ask();
    });
    expect(hook.now()).toMatchObject({
      asks: 1,
      state: { phase: 'answered', reading: { target: 'send', intent: { contact: 'Mummy' } } },
    });
    expect(asked).toHaveLength(0);
  });

  it('asks the model only for words the rules cannot read, and waits for a yes to a payment', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    expect(hook.now()).toMatchObject({ text: VAGUE, asks: 0, state: { phase: 'thinking' } });
    expect(asked[0]).toMatchObject({
      method: 'POST',
      path: '/api/ask/read',
      authorization: 'Bearer session-token',
      body: { text: VAGUE },
    });
    await hook.act(() => asked[0]?.answer(200, { reading: PAYMENT }));
    const { state } = hook.now();
    if (state.phase !== 'confirm') throw new Error(state.phase);
    expect(state.suggestion.reading.intent).toMatchObject({ type: 'send', contact: 'Mummy' });
    expect(hook.now().asks, 'nothing is offered before the yes').toBe(0);
    await hook.act(() => {
      hook.now().accept(state.suggestion.command);
    });
    expect(hook.now()).toMatchObject({
      text: state.suggestion.command,
      asks: 1,
      state: { phase: 'answered', reading: { target: 'send' } },
    });
    expect(asked, 'the yes is read by the rules alone').toHaveLength(1);
  });

  it('goes back to the start on a no', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    await hook.act(() => asked[0]?.answer(200, { reading: PAYMENT }));
    await hook.act(() => {
      hook.now().reject();
    });
    expect(hook.now()).toMatchObject({ text: VAGUE, asks: 0, state: { phase: 'idle' } });
  });

  it('says what its rules said when the model cannot be reached', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    await hook.act(() => asked[0]?.fail());
    expect(hook.now()).toMatchObject({
      asks: 1,
      state: { phase: 'answered', reading: { intent: { reason: 'not_understood' } } },
    });
  });

  it('lets go of the model’s answer once the words have changed, or were asked again', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    await hook.act(() => {
      hook.now().setText(`${VAGUE}!`);
    });
    expect([asked[0]?.dropped(), hook.now().state.phase]).toEqual([true, 'idle']);
    await hook.act(() => asked[0]?.answer(200, { reading: PAYMENT }));
    expect(hook.now().state.phase).toBe('idle');
    await hook.act(() => {
      hook.now().ask();
    });
    await hook.act(() => {
      hook.now().start('what is my balance');
    });
    expect([asked[1]?.dropped(), hook.now().state.phase]).toEqual([true, 'answered']);
  });

  it('never asks the model before the contacts are ready, nor about nothing', async () => {
    const hook = await box([], false);
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    await hook.render({ names: ['Mummy'], ready: true });
    await hook.act(() => {
      hook.now().start('   ');
    });
    expect(asked).toHaveLength(0);
  });

  it('drops the question on its way when the page is left', async () => {
    const hook = await box();
    await hook.act(() => {
      hook.now().start(VAGUE);
    });
    await hook.leave();
    expect(asked[0]?.dropped()).toBe(true);
  });
});
