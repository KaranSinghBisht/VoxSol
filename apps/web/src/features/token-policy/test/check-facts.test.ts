import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import {
  checkTokenFacts,
  compareMintFacts,
  factCheckLogFields,
  type MintReader,
} from '../check-facts';
import { TOKEN_POLICY } from '../facts';
import { MINT_ACCOUNTS, withInfo } from './mint-fixtures';

/** A reader that serves the real mint accounts, with `overrides` by mint. */
function chain(overrides: Record<string, unknown> = {}): MintReader {
  const accounts: Record<string, unknown> = {
    [TOKENS.SOL.mint]: MINT_ACCOUNTS.wsol,
    [TOKENS.USDC.mint]: MINT_ACCOUNTS.usdc,
    [TOKENS.USDT.mint]: MINT_ACCOUNTS.usdt,
    ...overrides,
  };
  return vi.fn<MintReader>((mint) => Promise.resolve(accounts[mint] ?? null));
}

/** A different, valid address to put in place of an authority. */
const STRANGER = 'Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH';

describe('checkTokenFacts', () => {
  it('raises no alert while the chain matches the record', async () => {
    const read = chain();
    expect(await checkTokenFacts(read)).toEqual({
      unchanged: ['SOL', 'USDC', 'USDT'],
      changed: [],
      unreadable: [],
      alert: false,
    });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('alerts when USDC gets a new freeze authority', async () => {
    const rotated = withInfo(MINT_ACCOUNTS.usdc, (info) => {
      info.freezeAuthority = STRANGER;
    });
    const report = await checkTokenFacts(chain({ [TOKENS.USDC.mint]: rotated }));
    expect(report.alert).toBe(true);
    expect(report.changed).toEqual([{ symbol: 'USDC', fields: ['freezeAuthority'] }]);
    expect(report.unchanged).toEqual(['SOL', 'USDT']);
  });

  it('alerts when wrapped SOL gains a freeze authority it never had', async () => {
    const gained = withInfo(MINT_ACCOUNTS.wsol, (info) => {
      info.freezeAuthority = STRANGER;
    });
    const report = await checkTokenFacts(chain({ [TOKENS.SOL.mint]: gained }));
    expect(report.changed).toEqual([{ symbol: 'SOL', fields: ['freezeAuthority'] }]);
  });

  it('alerts when USDT gives up its mint authority but keeps the freeze authority', async () => {
    const renounced = withInfo(MINT_ACCOUNTS.usdt, (info) => {
      info.mintAuthority = null;
    });
    const report = await checkTokenFacts(chain({ [TOKENS.USDT.mint]: renounced }));
    expect(report.changed).toEqual([{ symbol: 'USDT', fields: ['mintAuthority'] }]);
  });

  it('alerts when a mint moves to Token-2022 with a permanent delegate', async () => {
    const report = await checkTokenFacts(chain({ [TOKENS.USDC.mint]: MINT_ACCOUNTS.pyusd }));
    expect(report.changed).toEqual([
      {
        symbol: 'USDC',
        fields: [
          'program',
          'mintAuthority',
          'freezeAuthority',
          'extensions',
          'permanentDelegate',
          'transferFeeBasisPoints',
        ],
      },
    ]);
  });

  it('alerts when a mint cannot be read, without failing the others', async () => {
    const read = vi.fn<MintReader>((mint) =>
      mint === TOKENS.USDT.mint
        ? Promise.reject(new Error('429 https://mainnet.helius-rpc.com/?api-key=secret'))
        : chain()(mint),
    );
    const report = await checkTokenFacts(read);
    expect(report).toMatchObject({ unchanged: ['SOL', 'USDC'], unreadable: ['USDT'], alert: true });
    expect(JSON.stringify(factCheckLogFields(report))).not.toContain('secret');
  });

  it('counts an account that is not a mint as unreadable', async () => {
    const report = await checkTokenFacts(chain({ [TOKENS.USDC.mint]: { owner: 'x' } }));
    expect(report.unreadable).toEqual(['USDC']);
  });
});

describe('compareMintFacts and the log line', () => {
  it('finds nothing to report between a record and itself', () => {
    expect(compareMintFacts(TOKEN_POLICY.USDC.facts, TOKEN_POLICY.USDC.facts)).toEqual([]);
  });

  it('logs symbols and field names only', async () => {
    const rotated = withInfo(MINT_ACCOUNTS.usdc, (info) => {
      info.freezeAuthority = STRANGER;
      info.mintAuthority = STRANGER;
    });
    const report = await checkTokenFacts(chain({ [TOKENS.USDC.mint]: rotated }));
    expect(factCheckLogFields(report)).toEqual({
      alert: true,
      changed: 'USDC:mintAuthority+freezeAuthority',
      unreadable: '',
    });
  });
});
