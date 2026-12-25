/**
 * Set up before every test file (vitest.config.ts): nothing a test does leaves
 * this machine. A test fakes each answer it needs, and one that forgets fails
 * here instead of asking Solana, Jupiter or anyone else for real.
 */
const real = globalThis.fetch;

const HERE = new Set(['127.0.0.1', 'localhost']);

globalThis.fetch = async (input, init) => {
  const { host, hostname } = new URL(input instanceof Request ? input.url : input);
  if (HERE.has(hostname)) return real(input, init);
  throw new TypeError(`A test asked the network for ${host}. Fake its answer.`);
};
