import { getAddressDecoder, getAddressEncoder, getBase64Decoder, type Address } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { ChainUnavailableError, createBrowserChain } from '../browser-chain';
import {
  errorAnswer,
  fakeFetch,
  latestBlockhashAnswer,
  multipleAccountsAnswer,
  rawAccount,
  simulationAnswer,
  type FakeReply,
} from './recorded';

const URL = 'https://rpc.example.invalid/';
const SYSTEM = '11111111111111111111111111111111';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const LOOKUP_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';
const addressOf = (byte: number) => getAddressDecoder().decode(new Uint8Array(32).fill(byte));
const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const TABLE = addressOf(3);
const base64 = (bytes: Uint8Array) => getBase64Decoder().decode(bytes);

function chainWith(replies: FakeReply[]) {
  const fake = fakeFetch(replies);
  return { chain: createBrowserChain([URL], { fetch: fake.fetch }), calls: fake.calls };
}

/** A lookup table account's data: the 56-byte header (tag 1), then the addresses. */
function tableData(addresses: readonly Address[]): Uint8Array {
  const header = new Uint8Array(56);
  header[0] = 1;
  const body = addresses.flatMap((each) => [...getAddressEncoder().encode(each)]);
  return Uint8Array.from([...header, ...body]);
}

describe('the observation RPC over recorded shapes', () => {
  it('reads accounts with getMultipleAccounts, base64, at confirmed, with exact u64 lamports', async () => {
    const { chain, calls } = chainWith([
      {
        text: (id) =>
          multipleAccountsAnswer(id, 381_000_001, [
            rawAccount({ base64: '', lamports: '18446744073709551615', owner: SYSTEM }),
            'null',
          ]),
      },
    ]);
    const snapshot = await chain.check.rpc.getAccounts([WALLET, FRIEND]);
    expect(calls[0]?.body.method).toBe('getMultipleAccounts');
    expect(calls[0]?.body.params).toEqual([
      [WALLET, FRIEND],
      { commitment: 'confirmed', encoding: 'base64' },
    ]);
    expect(snapshot.slot).toBe(381_000_001n);
    expect(snapshot.accounts).toEqual([
      {
        lamports: 18446744073709551615n,
        programOwner: SYSTEM,
        executable: false,
        data: new Uint8Array(),
      },
      null,
    ]);
  });

  it('simulates the exact bytes with the parameters @voxsol/solana chose', async () => {
    const accounts = [
      rawAccount({ base64: '', lamports: '2000000000', owner: SYSTEM }),
      rawAccount({ base64: '', lamports: '1000000', owner: SYSTEM }),
    ];
    const { chain, calls } = chainWith([{ text: (id) => simulationAnswer(id, accounts) }]);
    const answer = await chain.check.rpc.simulate('AQID', [WALLET, FRIEND], 381_000_001n);
    expect(calls[0]?.body).toMatchObject({
      method: 'simulateTransaction',
      params: [
        'AQID',
        {
          encoding: 'base64',
          commitment: 'confirmed',
          sigVerify: false,
          replaceRecentBlockhash: false,
          minContextSlot: 381_000_001,
          accounts: { addresses: [WALLET, FRIEND], encoding: 'base64' },
        },
      ],
    });
    expect(answer).toMatchObject({
      failed: false,
      fee: 5000n,
      preBalances: [2_001_005_000n, 0n, 1n],
      preTokenBalances: [],
      loadedAddresses: { writable: [], readonly: [] },
    });
    expect(answer.accounts?.map((account) => account?.lamports)).toEqual([
      2_000_000_000n,
      1_000_000n,
    ]);
  });

  it('throws a fixed error into the checker when the RPC refuses, which it turns into a code', async () => {
    const { chain } = chainWith([{ text: (id) => errorAnswer(id) }]);
    const read = chain.check.rpc.getAccounts([WALLET]);
    await expect(read).rejects.toBeInstanceOf(ChainUnavailableError);
    await expect(read).rejects.toMatchObject({ failure: 'refused' });
  });

  it('throws when a simulation returns another number of post-states than asked', async () => {
    const one = [rawAccount({ base64: '', lamports: '1', owner: SYSTEM })];
    const { chain } = chainWith([{ text: (id) => simulationAnswer(id, one) }]);
    await expect(chain.check.rpc.simulate('AQID', [WALLET, FRIEND], 1n)).rejects.toMatchObject({
      failure: 'malformed',
    });
  });
});

describe('the lookup-table loader over recorded shapes', () => {
  it("reads each table's addresses itself, and only from the lookup table program", async () => {
    const forged = addressOf(4);
    const { chain, calls } = chainWith([
      {
        text: (id) =>
          multipleAccountsAnswer(id, 10, [
            rawAccount({
              base64: base64(tableData([WALLET, FRIEND])),
              lamports: '1',
              owner: LOOKUP_PROGRAM,
            }),
            rawAccount({
              base64: base64(tableData([WALLET])),
              lamports: '1',
              owner: TOKEN_PROGRAM,
            }),
          ]),
      },
    ]);
    const tables = await chain.check.loadLookupTables([TABLE, forged]);
    expect(calls[0]?.body.params).toEqual([
      [TABLE, forged],
      { commitment: 'confirmed', encoding: 'base64' },
    ]);
    expect(tables).toEqual({ [TABLE]: [WALLET, FRIEND] });
  });
});

describe('getLatestBlockhash', () => {
  it('returns the blockhash, its last valid block height and the slot', async () => {
    const blockhash = addressOf(9);
    const { chain, calls } = chainWith([{ text: (id) => latestBlockhashAnswer(id, blockhash) }]);
    expect(await chain.getLatestBlockhash()).toEqual({
      ok: true,
      value: { blockhash, lastValidBlockHeight: 359_000_150n, slot: 381_000_000n },
    });
    expect(calls[0]?.body.params).toEqual([{ commitment: 'confirmed' }]);
  });

  it('says why when nobody answers, so the UI can translate it', async () => {
    const { chain } = chainWith(['network-error']);
    expect(await chain.getLatestBlockhash()).toEqual({ ok: false, failure: 'unreachable' });
  });

  it('is read at least as far along as the check simulated, and refuses a node behind that', async () => {
    const accounts = [
      rawAccount({ base64: '', lamports: '2000000000', owner: SYSTEM }),
      rawAccount({ base64: '', lamports: '1000000', owner: SYSTEM }),
    ];
    const { chain, calls } = chainWith([
      { text: (id) => simulationAnswer(id, accounts) },
      { text: (id) => latestBlockhashAnswer(id, addressOf(9)) },
    ]);
    expect(chain.simulationSlot()).toBeNull();
    await chain.check.rpc.simulate('AQID', [WALLET, FRIEND], 381_000_001n);
    expect(chain.simulationSlot()).toBe(381_000_002n);
    // The recorded blockhash answer is at slot 381,000,000: behind the simulation.
    const behind = await chain.getLatestBlockhash(chain.simulationSlot() ?? undefined);
    expect(behind).toEqual({ ok: false, failure: 'malformed' });
    expect(calls[1]?.body.params).toEqual([
      { commitment: 'confirmed', minContextSlot: 381_000_002 },
    ]);
  });

  it('keeps the highest slot any simulation ran at', async () => {
    const accounts = [
      rawAccount({ base64: '', lamports: '2000000000', owner: SYSTEM }),
      rawAccount({ base64: '', lamports: '1000000', owner: SYSTEM }),
    ];
    const older = (id: number) =>
      simulationAnswer(id, accounts).replace('"slot":381000002', '"slot":381000001');
    const { chain } = chainWith([
      { text: (id) => simulationAnswer(id, accounts) },
      { text: older },
    ]);
    await chain.check.rpc.simulate('AQID', [WALLET, FRIEND], 381_000_001n);
    await chain.check.rpc.simulate('AQID', [WALLET, FRIEND], 381_000_001n);
    expect(chain.simulationSlot()).toBe(381_000_002n);
  });
});
