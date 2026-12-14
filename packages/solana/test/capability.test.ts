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

  it('is false when WebCrypto accepts a tampered signature', async () => {
    vi.spyOn(globalThis.crypto.subtle, 'verify').mockResolvedValue(true);
    expect(await canVerifySignatures()).toBe(false);
  });

  it('is true where only an empty message goes wrong, as on WebKit and every iPhone', async () => {
    const subtle = globalThis.crypto.subtle;
    const verify = subtle.verify.bind(subtle);
    vi.spyOn(subtle, 'verify').mockImplementation((algorithm, key, signature, data) =>
      data.byteLength === 0 ? Promise.resolve(false) : verify(algorithm, key, signature, data),
    );
    expect(await canVerifySignatures()).toBe(true);
  });
});
