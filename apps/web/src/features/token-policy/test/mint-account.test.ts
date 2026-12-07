import { describe, expect, it } from 'vitest';
import { TOKEN_2022_PROGRAM, TOKEN_POLICY } from '../facts';
import { parseMintAccount } from '../mint-account';
import { MINT_ACCOUNTS, withInfo } from './mint-fixtures';

describe('parseMintAccount on real mints', () => {
  it.each([
    ['SOL', MINT_ACCOUNTS.wsol],
    ['USDC', MINT_ACCOUNTS.usdc],
    ['USDT', MINT_ACCOUNTS.usdt],
  ] as const)('reads %s exactly as its record', (symbol, account) => {
    expect(parseMintAccount(account)).toEqual(TOKEN_POLICY[symbol].facts);
  });

  it('reads the Token-2022 controls of PayPal USD', () => {
    const delegate = '2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk';
    expect(parseMintAccount(MINT_ACCOUNTS.pyusd)).toEqual({
      program: TOKEN_2022_PROGRAM,
      decimals: 6,
      mintAuthority: 'DRXA1H9SjZPyPCEeuAWpfwk8GqVW6dZsKFAtdfpFwApX',
      freezeAuthority: delegate,
      extensions: [
        'confidentialTransferFeeConfig',
        'confidentialTransferMint',
        'metadataPointer',
        'mintCloseAuthority',
        'permanentDelegate',
        'tokenMetadata',
        'transferFeeConfig',
        'transferHook',
      ],
      permanentDelegate: delegate,
      transferHookProgram: null,
      transferFeeBasisPoints: 0,
    });
  });
});

describe('parseMintAccount refuses what is not a mint', () => {
  const usdc = MINT_ACCOUNTS.usdc as object;

  it.each([
    ['nothing', null],
    ['an account of another program', { ...usdc, owner: '11111111111111111111111111111111' }],
    ['a token account', { ...usdc, data: { parsed: { type: 'account', info: {} } } }],
    [
      'a freeze authority that is not an address',
      withInfo(usdc, (info) => {
        info.freezeAuthority = 'Circle';
      }),
    ],
    [
      'a permanent delegate without its state',
      withInfo(MINT_ACCOUNTS.pyusd, (info) => {
        info.extensions = [{ extension: 'permanentDelegate', state: {} }];
      }),
    ],
  ])('%s', (_label, account) => {
    expect(parseMintAccount(account)).toBeNull();
  });
});
