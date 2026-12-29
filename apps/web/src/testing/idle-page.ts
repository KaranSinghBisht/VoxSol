import { onTestFinished, vi } from 'vitest';

export interface Connection {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

export interface IdlePage {
  /** The page and its pictures have arrived. */
  readonly loaded: () => void;
  /** Nobody is busy: what waited for that runs. */
  readonly idle: () => void;
  readonly waitsForIdle: () => boolean;
}

/** For tests: a page that is still loading. The test says when it has loaded and when nobody is busy. */
export function openIdlePage(connection?: Connection): IdlePage {
  const onLoad = new Set<() => void>();
  const onIdle = new Map<number, () => void>();
  const document = { readyState: 'interactive' };
  let asked = 0;
  vi.stubGlobal('document', document);
  vi.stubGlobal('navigator', { connection });
  vi.stubGlobal('window', {
    addEventListener: (_name: 'load', work: () => void) => onLoad.add(work),
    removeEventListener: (_name: 'load', work: () => void) => onLoad.delete(work),
    requestIdleCallback: (work: () => void) => {
      asked += 1;
      onIdle.set(asked, work);
      return asked;
    },
    cancelIdleCallback: (id: number) => onIdle.delete(id),
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return {
    loaded: () => {
      document.readyState = 'complete';
      for (const work of [...onLoad]) work();
    },
    idle: () => {
      const waiting = [...onIdle.values()];
      onIdle.clear();
      for (const work of waiting) work();
    },
    waitsForIdle: () => onIdle.size > 0,
  };
}

/** Visitors who asked for little, or can only have little. */
export const SPARING: readonly (readonly [who: string, connection: Connection])[] = [
  ['asked to spare their data', { saveData: true }],
  ['has a very slow connection', { effectiveType: '2g' }],
  ['has the slowest connection there is', { effectiveType: 'slow-2g' }],
];
