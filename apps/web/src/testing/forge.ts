import {
  compileTransaction,
  decompileTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from '@solana/kit';

type Change = (instructions: readonly Instruction[]) => readonly Instruction[];

/**
 * For tests: the same transaction with other instructions, as a server that
 * steals would send it. Fees, blockhash and payer stay as they were, so only
 * what it does differs.
 */
export function forged(wire: string, change: Change): string {
  const { messageBytes } = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const compiled = getCompiledTransactionMessageDecoder().decode(messageBytes);
  if (compiled.version !== 0 || !('lifetimeToken' in compiled)) throw new Error('not one of ours');
  const message = decompileTransactionMessage(compiled);
  return getBase64EncodedWireTransaction(
    compileTransaction({ ...message, instructions: [...change(message.instructions)] }),
  );
}
