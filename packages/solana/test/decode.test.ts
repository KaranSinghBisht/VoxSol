import {
  AccountRole,
  getAddressDecoder,
  getAddressEncoder,
  compressTransactionMessageUsingAddressLookupTables,
  compileTransaction,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  type Address,
  type Instruction,
} from '@solana/kit';
import { describe, expect, it } from 'vitest';
import {
  createLookupTableLoader,
  decodeTransaction,
  type LookupTableLoader,
} from '../src/decode/index';
import {
  NO_TABLES,
  addressOf,
  base64,
  compiledOf,
  messageOf,
  tablesLoader,
  wireOf,
  wireOfCompiled,
  type Compiled,
} from './helpers/transactions';

const SYSTEM = '11111111111111111111111111111111' as Address;
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as Address;
const WALLET = addressOf(1);
const FRIEND = addressOf(2);
const ATTACKER = addressOf(66);
const TABLE = addressOf(90);

/** A System transfer of 1,000 lamports, built by hand so the test doesn't trust a client. */
function transfer(from: Address, to: Address): Instruction {
  return {
    programAddress: SYSTEM,
    accounts: [
      { address: from, role: AccountRole.WRITABLE_SIGNER },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data: Uint8Array.from([2, 0, 0, 0, 0xe8, 0x03, 0, 0, 0, 0, 0, 0]),
  };
}

/** A token Approve whose accounts can come from a lookup table. */
function approve(source: Address, delegate: Address, owner: Address): Instruction {
  return {
    programAddress: TOKEN,
    accounts: [
      { address: source, role: AccountRole.WRITABLE },
      { address: delegate, role: AccountRole.READONLY },
      { address: owner, role: AccountRole.READONLY_SIGNER },
    ],
    data: Uint8Array.from([4, 1, 0, 0, 0, 0, 0, 0, 0]),
  };
}

async function decodeOk(wire: string, loader: LookupTableLoader = NO_TABLES) {
  const decoded = await decodeTransaction(wire, loader);
  if (!decoded.ok) throw new Error(`expected a decoded transaction, got ${decoded.reason}`);
  return decoded.value;
}

async function reasonFor(wire: string, loader: LookupTableLoader = NO_TABLES) {
  const decoded = await decodeTransaction(wire, loader);
  return decoded.ok ? 'decoded' : decoded.reason;
}

/** A v0 transaction whose instruction accounts sit in a lookup table. */
function wireWithTable(instructions: readonly Instruction[], table: readonly Address[]): string {
  const message = compressTransactionMessageUsingAddressLookupTables(
    messageOf(WALLET, instructions),
    { [TABLE]: [...table] },
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}

describe('decodeTransaction: what a transaction says', () => {
  it.each(['legacy', 0] as const)('decodes a %s transfer', async (version) => {
    const decoded = await decodeOk(wireOf(WALLET, [transfer(WALLET, FRIEND)], version));
    expect(decoded.version).toBe(version);
    expect(decoded.feePayer).toBe(WALLET);
    expect(decoded.signers).toEqual([{ address: WALLET, writable: true, signed: false }]);
    expect(decoded.instructions).toHaveLength(1);
    expect(decoded.instructions[0]).toEqual({
      programAddress: SYSTEM,
      accounts: [
        { address: WALLET, signer: true, writable: true },
        { address: FRIEND, signer: false, writable: true },
      ],
      data: Uint8Array.from([2, 0, 0, 0, 0xe8, 0x03, 0, 0, 0, 0, 0, 0]),
    });
    expect(decoded.lookupTables).toEqual([]);
  });

  it('lists every account with its role, in message order', async () => {
    const decoded = await decodeOk(wireOf(WALLET, [transfer(WALLET, FRIEND)]));
    expect(decoded.accounts).toEqual([
      { address: WALLET, signer: true, writable: true, fromLookupTable: false },
      { address: FRIEND, signer: false, writable: true, fromLookupTable: false },
      { address: SYSTEM, signer: false, writable: false, fromLookupTable: false },
    ]);
  });

  it('tells a second signer who only signs from one whose account is written', async () => {
    const signs = (role: AccountRole): Instruction => ({
      programAddress: TOKEN,
      accounts: [{ address: FRIEND, role }],
    });
    for (const [role, writable] of [
      [AccountRole.READONLY_SIGNER, false],
      [AccountRole.WRITABLE_SIGNER, true],
    ] as const) {
      const decoded = await decodeOk(wireOf(WALLET, [signs(role)]));
      expect(decoded.accounts.slice(0, 2)).toEqual([
        { address: WALLET, signer: true, writable: true, fromLookupTable: false },
        { address: FRIEND, signer: true, writable, fromLookupTable: false },
      ]);
      expect(decoded.signers[1]).toEqual({ address: FRIEND, writable, signed: false });
    }
  });

  it('says which signatures are already present', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    const unsigned = getBase64Encoder().encode(wireOfCompiled(compiled));
    const signed = Uint8Array.from(unsigned);
    signed.fill(7, 1, 65);
    const decoded = await decodeOk(base64(signed));
    expect(decoded.signers[0]?.signed).toBe(true);
  });

  it('keeps the exact message bytes the signatures cover', async () => {
    const wire = wireOf(WALLET, [transfer(WALLET, FRIEND)]);
    const decoded = await decodeOk(wire);
    const bytes = getBase64Encoder().encode(wire);
    expect([...decoded.messageBytes]).toEqual([...bytes.slice(65)]);
    expect(decoded.wire).toBe(wire);
  });
});

describe('decodeTransaction: lookup tables', () => {
  it('resolves accounts through the caller’s loader, writable before read-only', async () => {
    const wire = wireWithTable([approve(FRIEND, ATTACKER, WALLET)], [FRIEND, ATTACKER]);
    const decoded = await decodeOk(wire, tablesLoader({ [TABLE]: [FRIEND, ATTACKER] }));
    expect(decoded.lookupTables).toEqual([TABLE]);
    expect(decoded.loadedAddresses).toEqual({ writable: [FRIEND], readonly: [ATTACKER] });
    expect(decoded.accounts.filter((account) => account.fromLookupTable)).toEqual([
      { address: FRIEND, signer: false, writable: true, fromLookupTable: true },
      { address: ATTACKER, signer: false, writable: false, fromLookupTable: true },
    ]);
  });

  it('shows an instruction whose accounts hide behind a lookup table', async () => {
    const wire = wireWithTable([approve(FRIEND, ATTACKER, WALLET)], [FRIEND, ATTACKER]);
    const decoded = await decodeOk(wire, tablesLoader({ [TABLE]: [FRIEND, ATTACKER] }));
    expect(decoded.instructions[0]?.programAddress).toBe(TOKEN);
    expect(decoded.instructions[0]?.accounts.map((account) => account.address)).toEqual([
      FRIEND,
      ATTACKER,
      WALLET,
    ]);
  });

  it('reads a table as the browser’s loader sees it, not as the builder meant it', async () => {
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [FRIEND]);
    const decoded = await decodeOk(wire, tablesLoader({ [TABLE]: [ATTACKER] }));
    expect(decoded.instructions[0]?.accounts[1]?.address).toBe(ATTACKER);
  });

  it('refuses a table the loader does not return', async () => {
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [FRIEND]);
    expect(await reasonFor(wire, NO_TABLES)).toBe('lookup_table_unavailable');
  });

  it('refuses when the loader fails, without passing its error on', async () => {
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [FRIEND]);
    const failing: LookupTableLoader = () => Promise.reject(new Error('rpc down: secret detail'));
    const decoded = await decodeTransaction(wire, failing);
    expect(decoded).toEqual({ ok: false, reason: 'lookup_table_unavailable' });
  });

  it('refuses a table whose entries are not addresses', async () => {
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [FRIEND]);
    const loader = tablesLoader({ [TABLE]: ['not an address' as Address] });
    expect(await reasonFor(wire, loader)).toBe('lookup_table_unavailable');
  });

  it('refuses an index past the end of the table', async () => {
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [ATTACKER, FRIEND]);
    expect(await reasonFor(wire, tablesLoader({ [TABLE]: [ATTACKER] }))).toBe(
      'lookup_index_out_of_range',
    );
  });

  it('refuses a program loaded from a lookup table', async () => {
    // Accounts 0 to 2 are static (wallet, friend, System); account 3 is the Token program, loaded.
    const compiled = withLookup(compiledOf(WALLET, [transfer(WALLET, FRIEND)]), [], [0]);
    const tampered = withInstruction(compiled, { programAddressIndex: 3, accountIndices: [0, 1] });
    expect(await reasonFor(wireOfCompiled(tampered), tablesLoader({ [TABLE]: [TOKEN] }))).toBe(
      'program_from_lookup_table',
    );
  });

  it('refuses a lookup that loads nothing', async () => {
    const compiled = withLookup(compiledOf(WALLET, [transfer(WALLET, FRIEND)]), [], []);
    expect(await reasonFor(wireOfCompiled(compiled), tablesLoader({ [TABLE]: [FRIEND] }))).toBe(
      'malformed_transaction',
    );
  });

  it('refuses an address loaded twice', async () => {
    const compiled = withLookup(compiledOf(WALLET, [transfer(WALLET, FRIEND)]), [0], []);
    expect(await reasonFor(wireOfCompiled(compiled), tablesLoader({ [TABLE]: [FRIEND] }))).toBe(
      'duplicate_account',
    );
  });
});

function withLookup(compiled: Compiled, writable: number[], readonly: number[]): Compiled {
  if (compiled.version !== 0) throw new Error('lookups need a v0 message');
  return {
    ...compiled,
    addressTableLookups: [
      { lookupTableAddress: TABLE, writableIndexes: writable, readonlyIndexes: readonly },
    ],
  };
}

function withInstruction(
  compiled: Compiled,
  instruction: { programAddressIndex: number; accountIndices: number[] },
): Compiled {
  if (compiled.version === 1) throw new Error('v1 is not used here');
  return { ...compiled, instructions: [{ ...instruction, data: Uint8Array.from([2]) }] };
}

describe('decodeTransaction: refusals', () => {
  const good = wireOf(WALLET, [transfer(WALLET, FRIEND)]);
  const goodBytes = Uint8Array.from(getBase64Encoder().encode(good));

  it.each([
    ['an empty string', ''],
    ['text that is not base64', 'not base64!'],
    ['base64 with a line break', `${good.slice(0, 8)}\n${good.slice(8)}`],
    ['truncated bytes', base64(goodBytes.slice(0, goodBytes.length - 5))],
    ['bytes after the message', base64(Uint8Array.from([...goodBytes, 0]))],
    ['more than 1,232 bytes', base64(new Uint8Array(1233))],
  ])('refuses %s', async (_label, wire) => {
    expect(await reasonFor(wire)).toBe('malformed_transaction');
  });

  it('refuses a signature count that disagrees with the header', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    expect(await reasonFor(wireOfCompiled(compiled, 2))).toBe('malformed_transaction');
  });

  it.each([
    ['a v1 transaction, message first', Uint8Array.from([0x81, ...goodBytes])],
    ['a version-1 message after the signatures', versioned(goodBytes, 0x81)],
    ['a version-2 message after the signatures', versioned(goodBytes, 0x82)],
  ])('refuses %s', async (_label, bytes) => {
    expect(await reasonFor(base64(bytes))).toBe('unsupported_version');
  });

  it('refuses a header whose fee payer is read-only', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    const tampered = { ...compiled, header: { ...compiled.header, numReadonlySignerAccounts: 1 } };
    expect(await reasonFor(wireOfCompiled(tampered))).toBe('malformed_transaction');
  });

  it('refuses a header with more read-only accounts than there are non-signers', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    // Three static accounts, one signer: at most two can be read-only non-signers.
    const tampered = {
      ...compiled,
      header: { ...compiled.header, numReadonlyNonSignerAccounts: 3 },
    };
    expect(await reasonFor(wireOfCompiled(tampered))).toBe('malformed_transaction');
  });

  it('refuses more than 256 accounts in all, counting those from lookup tables', async () => {
    // Distinct addresses: byte 0 counts, the rest is a pattern no other test address has.
    const distinct = (index: number) =>
      getAddressDecoder().decode(
        Uint8Array.from({ length: 32 }, (_, at) => (at === 0 ? index : at === 1 ? 200 : 77)),
      );
    const table = Array.from({ length: 254 }, (_, index) => distinct(index));
    const loader = tablesLoader({ [TABLE]: table });
    const at = (count: number) =>
      wireOfCompiled(
        withLookup(
          compiledOf(WALLET, [transfer(WALLET, FRIEND)]),
          Array.from({ length: count }, (_, i) => i),
          [],
        ),
      );
    expect(await reasonFor(at(253), loader)).toBe('decoded');
    expect(await reasonFor(at(254), loader)).toBe('malformed_transaction');
  });

  it('refuses the same static account twice', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    const tampered = { ...compiled, staticAccounts: [WALLET, WALLET, SYSTEM] };
    expect(await reasonFor(wireOfCompiled(tampered))).toBe('duplicate_account');
  });

  it('refuses the fee payer as a program', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    const tampered = withInstruction(compiled, { programAddressIndex: 0, accountIndices: [0, 1] });
    expect(await reasonFor(wireOfCompiled(tampered))).toBe('malformed_transaction');
  });

  it('refuses an account index past the last account', async () => {
    const compiled = compiledOf(WALLET, [transfer(WALLET, FRIEND)]);
    const tampered = withInstruction(compiled, { programAddressIndex: 2, accountIndices: [0, 9] });
    expect(await reasonFor(wireOfCompiled(tampered))).toBe('malformed_transaction');
  });
});

describe('decodeTransaction: canonical encoding', () => {
  it('refuses a message whose account count is padded to two bytes', async () => {
    const wire = wireOf(WALLET, [transfer(WALLET, FRIEND)]);
    const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
    // Signature count (1), one signature (64), version (1), header (3), then the account count.
    const at = 1 + 64 + 1 + 3;
    expect(bytes[at]).toBe(3);
    const padded = Uint8Array.from([...bytes.slice(0, at), 0x83, 0x00, ...bytes.slice(at + 1)]);
    expect(await reasonFor(base64(padded))).toBe('malformed_transaction');
  });
});

describe('createLookupTableLoader', () => {
  const LUT_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';

  /** A lookup table account: the 56-byte header (tag 1), then the addresses. */
  function tableData(addresses: readonly Address[], tag = 1): Uint8Array {
    const header = new Uint8Array(56);
    header[0] = tag;
    const encoder = getAddressEncoder();
    return Uint8Array.from([...header, ...addresses.flatMap((each) => [...encoder.encode(each)])]);
  }

  function rpcAnswering(owner: string, data: Uint8Array, calls: unknown[] = []) {
    const account = {
      data: [base64(data), 'base64'],
      executable: false,
      lamports: 1n,
      owner,
      space: BigInt(data.length),
    };
    return {
      getMultipleAccounts: (addresses: readonly Address[], config: unknown) => {
        calls.push({ addresses, config });
        return { send: () => Promise.resolve({ context: { slot: 1n }, value: [account] }) };
      },
    } as unknown as Parameters<typeof createLookupTableLoader>[0];
  }

  it('reads tables with one base64 getMultipleAccounts call at confirmed', async () => {
    const calls: unknown[] = [];
    const tables = await createLookupTableLoader(
      rpcAnswering(LUT_PROGRAM, tableData([FRIEND, ATTACKER]), calls),
    )([TABLE]);
    expect(tables).toEqual({ [TABLE]: [FRIEND, ATTACKER] });
    expect(calls).toEqual([
      { addresses: [TABLE], config: { commitment: 'confirmed', encoding: 'base64' } },
    ]);
  });

  it.each([
    ['an account another program owns', SYSTEM, tableData([FRIEND])],
    ['an account whose tag is not a lookup table', LUT_PROGRAM, tableData([FRIEND], 0)],
    ['data that is not whole addresses', LUT_PROGRAM, Uint8Array.from([...tableData([FRIEND]), 1])],
    ['data shorter than the header', LUT_PROGRAM, new Uint8Array(40)],
  ])('leaves out %s, which the decoder then refuses', async (_label, owner, data) => {
    const loader = createLookupTableLoader(rpcAnswering(owner, data));
    expect(await loader([TABLE])).toEqual({});
    const wire = wireWithTable([transfer(WALLET, FRIEND)], [FRIEND]);
    expect(await reasonFor(wire, loader)).toBe('lookup_table_unavailable');
  });
});

/** The same signatures with the message's version byte replaced (legacy messages have none). */
function versioned(bytes: Uint8Array, versionByte: number): Uint8Array {
  const copy = Uint8Array.from(bytes);
  copy[65] = versionByte;
  return copy;
}
