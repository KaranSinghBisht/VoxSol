import {
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  getAddressDecoder,
  getBase64EncodedWireTransaction,
} from '@solana/kit';
import { expect, it } from 'vitest';
import { decodeTransaction } from '../src/decode/index';
import {
  FRIEND_TOKENS,
  MINT,
  WALLET,
  WALLET_TOKENS,
  transferChecked,
  transferSol,
} from './helpers/instructions';
import {
  BLOCKHASH,
  NO_TABLES,
  addressOf,
  messageOf,
  tablesLoader,
  wireOf,
} from './helpers/transactions';

it.each(['legacy', 0] as const)(
  'preserves the blockhash and wire of a %s message',
  async (version) => {
    const wire = wireOf(WALLET, [transferSol()], version);
    const decoded = await decodeTransaction(wire, NO_TABLES);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.value.lifetimeToken).toBe(BLOCKHASH.blockhash);
    expect(decoded.value.wire).toBe(wire);
    expect(decoded.value.version).toBe(version);
  },
);

it('resolves slots 0 and 255 with a second table and preserves the instruction order', async () => {
  const entries = Array.from({ length: 256 }, (_, index) => {
    const bytes = new Uint8Array(32).fill(70);
    bytes[0] = index;
    return getAddressDecoder().decode(bytes);
  });
  entries[0] = MINT;
  entries[255] = WALLET_TOKENS;
  const tables = { [addressOf(90)]: entries, [addressOf(91)]: [FRIEND_TOKENS] };
  const message = compressTransactionMessageUsingAddressLookupTables(
    messageOf(WALLET, [transferChecked()]),
    tables,
  );
  const wire = getBase64EncodedWireTransaction(compileTransaction(message));
  const decoded = await decodeTransaction(wire, tablesLoader(tables));
  if (!decoded.ok) throw new Error(decoded.reason);
  expect(decoded.value.lookupTables).toHaveLength(2);
  expect(decoded.value.loadedAddresses.readonly).toEqual([MINT]);
  expect(decoded.value.loadedAddresses.writable).toHaveLength(2);
  expect(decoded.value.instructions[0]?.accounts).toEqual([
    { address: WALLET_TOKENS, signer: false, writable: true },
    { address: MINT, signer: false, writable: false },
    { address: FRIEND_TOKENS, signer: false, writable: true },
    { address: WALLET, signer: true, writable: true },
  ]);
});
