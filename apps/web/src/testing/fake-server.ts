import { vi } from 'vitest';

/** One request the page made, waiting for the test to answer it. */
export interface Asked {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | null;
  /** The JSON it sent, or null. */
  readonly body: unknown;
  /** Whether the page has given up on it. */
  readonly dropped: () => boolean;
  readonly answer: (status: number, body: unknown, headers?: Record<string, string>) => void;
  /** The network failed. */
  readonly fail: () => void;
}

/**
 * For tests: stands in for VoxSol's server. Every request waits in the list
 * until the test answers it, so answers can come late, or out of order.
 * Undo it with vi.unstubAllGlobals().
 */
export function fakeServer(): Asked[] {
  const asked: Asked[] = [];
  const answerLater = (path: string, init: RequestInit = {}): Promise<Response> =>
    new Promise((resolve, reject) => {
      const drop = () => {
        reject(new Error('The page dropped this request.'));
      };
      init.signal?.addEventListener('abort', drop);
      asked.push({
        method: init.method ?? 'GET',
        path,
        authorization: new Headers(init.headers).get('Authorization'),
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null,
        dropped: () => init.signal?.aborted ?? false,
        answer: (status, body, headers) => {
          resolve(Response.json(body, { status, headers }));
        },
        fail: () => {
          reject(new Error('No network.'));
        },
      });
    });
  vi.stubGlobal('fetch', answerLater);
  return asked;
}
