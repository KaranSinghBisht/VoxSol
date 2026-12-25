import { lamports } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { setUpBeta, tokenBalance, USDC, WSOL } from '@voxsol/allowance/testing';
import { describe, expect, it } from 'vitest';
import { tradeShown } from '../gate/spend-figures';
import { canSpend } from '../spend/can-spend';
import { accountAt } from './spend-chain';
import { loadSpend } from './spend-loaded';

describe('the SOL an allowance can swap', () => {
  it('shows the SOL it holds, which it keeps wrapped, on a swap out of SOL', async () => {
    const beta = await setUpBeta();
    const loaded = await loadSpend(beta);
    const role = loaded.view.roles.find((each) => each.tokens.some((row) => row.mint === WSOL));
    if (role === undefined) throw new Error('no role that swaps');
    const shown = tradeShown(loaded, {
      inputMint: WSOL,
      outputMint: USDC,
      amount: 1n,
      minimum: 1n,
      roleId: role.id,
    });
    expect(shown.held).toBe(50_000_000n);
  });

  it('never takes the deposit of its SOL account for SOL it could swap', async () => {
    const beta = await setUpBeta();
    const source = await findAllowanceTokenAccount(beta.plan.accounts.wallet, WSOL);
    const account = accountAt(beta.svm, source);
    if (account === null) throw new Error('no SOL in the allowance');
    // Nearly all of it swapped already: a thousand lamports left, beside the deposit.
    const deposit = account.lamports - tokenBalance(beta.svm, source);
    expect(deposit).toBeGreaterThan(0n);
    const data = Uint8Array.from(account.data);
    new DataView(data.buffer).setBigUint64(64, 1_000n, true);
    beta.svm.setAccount({
      address: source,
      data,
      executable: false,
      lamports: lamports(deposit + 1_000n),
      programAddress: account.programOwner,
      space: BigInt(data.length),
    });
    const snapshot = { ...(await loadSpend(beta)), unfinished: false };
    const swap = (amount: bigint) =>
      canSpend(snapshot, { kind: 'trade', inputMint: WSOL, outputMint: USDC, amount });
    expect(await swap(1_000n)).toMatchObject({ ok: true });
    const over = { ok: false, reason: 'more_than_held', held: 1_000n };
    expect(await swap(1_001n)).toEqual(over);
    expect(await swap(deposit + 1_000n)).toEqual(over);
  });
});
