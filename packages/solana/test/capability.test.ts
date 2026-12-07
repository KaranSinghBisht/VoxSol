import { afterEach, describe, expect, it, vi } from 'vitest';
import { canVerifySignatures } from '../src/verify/index';

describe('canVerifySignatures', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is true where WebCrypto verifies Ed25519, as Node 22 does', async () => {
    expect(await canVerifySignatures()).toBe(true);
  });

  it('is false when WebCrypto cannot import an Ed25519 key', async () => {
    vi.spyOn(globalThis.crypto.subtle, 'importKey').mockRejectedValue(
      new Error('Ed25519 unsupported'),
    );
    expect(await canVerifySignatures()).toBe(false);
  });

  it('is false when WebCrypto gets the known answer wrong', async () => {
    vi.spyOn(globalThis.crypto.subtle, 'verify').mockResolvedValue(false);
    expect(await canVerifySignatures()).toBe(false);
  });
});
