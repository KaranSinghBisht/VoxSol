import { describe, expect, it } from 'vitest';
import { readInbox } from '../inbox-schema';
import { inbox, sendRequest, swapRequest } from './fixtures';

describe('reading GET /api/agent', () => {
  it('keeps a valid answer, including the amount as the exact string', () => {
    const body = inbox([swapRequest(), sendRequest()]);
    expect(readInbox(body)).toEqual(body);
    expect(readInbox(body)?.requests[0]?.amount).toBe('10');
  });

  it('treats an extra field, a bad pause, or a bad amount as no answer', () => {
    const body = inbox([swapRequest()]);
    expect(readInbox({ ...body, extra: true })).toBeNull();
    expect(readInbox({ ...body, paused: 'nope' })).toBeNull();
    expect(readInbox(inbox([swapRequest({ amount: '10.0.0' })]))).toBeNull();
    expect(readInbox({ ...body, requests: [{ ...swapRequest(), amount: 10 }] })).toBeNull();
    expect(readInbox(inbox([swapRequest({ clientName: '' })]))).toBeNull();
  });
});
