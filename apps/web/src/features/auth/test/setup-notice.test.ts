import { afterEach, describe, expect, it, vi } from 'vitest';
import { SetupNotice } from '../setup-notice';

describe('SetupNotice', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['production', 'test'])('fails closed when NODE_ENV is %s', (nodeEnv) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    expect(() => SetupNotice()).toThrow('Sign-in is not configured');
  });
});
