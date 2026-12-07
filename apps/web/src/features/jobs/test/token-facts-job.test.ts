import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import { UpstreamError } from '@/features/portfolio/server/upstream';
import type { MintReader } from '@/features/token-policy/check-facts';
import { MINT_ACCOUNTS, withInfo } from '@/features/token-policy/test/mint-fixtures';
import { tokenFactsJob } from '../server/token-facts-job';

/** Helius keys are UUIDs; a made-up one. */
const HELIUS_KEY = '00000000-0000-4000-8000-000000000000';
const ENV = { HELIUS_API_KEY: HELIUS_KEY };
const STRANGER = 'Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH';

function chain(overrides: Record<string, unknown> = {}): MintReader {
  const accounts: Record<string, unknown> = {
    [TOKENS.SOL.mint]: MINT_ACCOUNTS.wsol,
    [TOKENS.USDC.mint]: MINT_ACCOUNTS.usdc,
    [TOKENS.USDT.mint]: MINT_ACCOUNTS.usdt,
    ...overrides,
  };
  return (mint) => {
    const account = accounts[mint];
    return account instanceof Error ? Promise.reject(account) : Promise.resolve(account ?? null);
  };
}

describe('the token facts job', () => {
  it('needs a usable Helius key, and says which way it is missing', async () => {
    const reader = vi.fn();
    const job = tokenFactsJob({ reader });
    expect(await job.run({})).toEqual({ kind: 'not_configured', reason: 'helius_key_missing' });
    expect(await job.run({ HELIUS_API_KEY: 'https://x' })).toEqual({
      kind: 'not_configured',
      reason: 'helius_key_malformed',
    });
    expect(reader).not.toHaveBeenCalled();
  });

  it('raises nothing while the chain matches the record, reading with the Helius key', async () => {
    const reader = vi.fn(() => chain());
    const outcome = await tokenFactsJob({ reader }).run(ENV);
    expect(outcome).toEqual({
      kind: 'done',
      summary: { unchanged: 'SOL,USDC,USDT', changed: '', unreadable: '' },
      log: { unchanged: 'SOL,USDC,USDT', changed: '', unreadable: '', readFailures: '' },
    });
    expect(reader).toHaveBeenCalledWith(HELIUS_KEY);
  });

  it('raises a changed authority, naming the token and the field, never the address', async () => {
    const rotated = withInfo(MINT_ACCOUNTS.usdc, (info) => {
      info.freezeAuthority = STRANGER;
    });
    const reader = () => chain({ [TOKENS.USDC.mint]: rotated });
    const outcome = await tokenFactsJob({ reader }).run(ENV);
    expect(outcome).toMatchObject({
      kind: 'alert',
      reasons: ['changed', 'USDC:freezeAuthority'],
      summary: { changed: 'USDC:freezeAuthority' },
    });
    expect(JSON.stringify(outcome)).not.toContain(STRANGER);
  });

  it('raises a mint that cannot be read, logging the failure kind only', async () => {
    const timeout = new UpstreamError('helius', 'timeout', 'TimeoutError');
    const reader = () => chain({ [TOKENS.USDT.mint]: timeout });
    const outcome = await tokenFactsJob({ reader }).run(ENV);
    expect(outcome).toMatchObject({
      kind: 'alert',
      reasons: ['unreadable', 'USDT'],
      log: { unreadable: 'USDT', readFailures: 'timeout' },
    });
  });

  it('raises a program change: a mint moved to Token-2022', async () => {
    const reader = () => chain({ [TOKENS.USDC.mint]: MINT_ACCOUNTS.pyusd });
    const outcome = await tokenFactsJob({ reader }).run(ENV);
    expect(outcome.kind).toBe('alert');
    expect(outcome.kind === 'alert' ? outcome.summary.changed : '').toMatch(/^USDC:program\+/);
  });
});
