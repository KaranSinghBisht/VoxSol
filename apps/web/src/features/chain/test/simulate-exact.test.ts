import { getAddressDecoder, type Address } from '@solana/kit';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import { describe, expect, it } from 'vitest';
import { createBrowserChain } from '../browser-chain';
import { fakeFetch, multipleAccountsAnswer, rawAccount, simulationAnswer } from './recorded';

const addressOf = (byte: number): Address =>
  getAddressDecoder().decode(new Uint8Array(32).fill(byte));
const WALLET = addressOf(1);
const CONFIG = addressOf(9);
const SYSTEM = '11111111111111111111111111111111';

describe('simulateExact', () => {
  it('reads accounts, then simulates at that slot, and includes the config', async () => {
    const account = rawAccount({ base64: '', lamports: '2000000000', owner: SYSTEM });
    const fake = fakeFetch([
      { text: (id) => multipleAccountsAnswer(id, 381_000_001, [account, account]) },
      { text: (id) => simulationAnswer(id, [account, account]) },
    ]);
    const chain = createBrowserChain(['https://rpc.example.invalid/'], { fetch: fake.fetch });
    const transaction = {
      version: 0,
      feePayer: WALLET,
      signers: [{ address: WALLET, writable: true, signed: false }],
      accounts: [
        { address: WALLET, signer: true, writable: true, fromLookupTable: false },
        { address: CONFIG, signer: false, writable: true, fromLookupTable: false },
      ],
      instructions: [],
      lookupTables: [],
      loadedAddresses: { writable: [], readonly: [] },
      lifetimeToken: 'blockhash',
      messageBytes: new Uint8Array(),
      wire: 'AAAA',
    } as DecodedTransaction;
    await chain.simulateExact({
      transaction,
      computeBudget: { unitLimit: 400_000, unitPrice: 25_000n, priorityFee: 10_000n },
      wallet: WALLET,
      // Not in the transaction, so not asked for: a node refuses more accounts than it names.
      userTokenAccounts: [addressOf(4)],
      config: CONFIG,
    });
    expect(fake.calls[0]?.body.method).toBe('getMultipleAccounts');
    expect(fake.calls[0]?.body.params[0]).toEqual([CONFIG, WALLET]);
    expect(fake.calls[1]?.body).toMatchObject({
      method: 'simulateTransaction',
      params: [
        'AAAA',
        {
          encoding: 'base64',
          commitment: 'confirmed',
          sigVerify: false,
          replaceRecentBlockhash: false,
          minContextSlot: 381_000_001,
          accounts: { addresses: [CONFIG, WALLET], encoding: 'base64' },
        },
      ],
    });
  });
});
