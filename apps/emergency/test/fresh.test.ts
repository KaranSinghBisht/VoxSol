import { describe, expect, it } from 'vitest';
import { chainToSend, PREVIEW_MAX_AGE_MS, signChoice } from '../src/flow/fresh';

describe('a stale preview is not signed', () => {
  it('asks for a new preview when the injected clock is past 20 seconds', () => {
    const preparedAt = 1_000;
    expect(signChoice(preparedAt, preparedAt + PREVIEW_MAX_AGE_MS)).toBe('sign');
    expect(signChoice(preparedAt, preparedAt + PREVIEW_MAX_AGE_MS + 1)).toBe('refresh');
  });

  it('sends on the chain stored with the preview', async () => {
    let sent = '';
    const prepared = {
      chain: {
        send: (wire: string) => {
          sent = wire;
          return Promise.resolve('sig');
        },
      },
    };
    await chainToSend(prepared).send('checked');
    expect(sent).toBe('checked');
  });
});
