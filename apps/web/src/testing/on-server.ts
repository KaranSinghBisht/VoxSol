type JupiterModule = typeof import('@voxsol/solana/jupiter');

/** The machine's own time, which only goes forward, whatever date a test says it is. */
const machineTime = () => performance.timeOrigin + performance.now();

/**
 * For tests: Jupiter's client, which refuses to start in a browser. Here the
 * page and the server share one process, so the page is out of sight while
 * the server starts it, and back before anything else runs. One server
 * outlives many tests, so the wait between two requests to Jupiter is
 * measured by the machine's time.
 */
export function onServer(jupiter: JupiterModule): JupiterModule {
  return {
    ...jupiter,
    createRateLimiter: (options) =>
      jupiter.createRateLimiter({ ...options, clock: { ...options.clock, now: machineTime } }),
    createJupiterClient: (options) => {
      const page = Object.getOwnPropertyDescriptor(globalThis, 'document');
      if (page === undefined) return jupiter.createJupiterClient(options);
      Reflect.deleteProperty(globalThis, 'document');
      try {
        return jupiter.createJupiterClient(options);
      } finally {
        Object.defineProperty(globalThis, 'document', page);
      }
    },
  };
}
