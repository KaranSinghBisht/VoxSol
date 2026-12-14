import { getTransactionDecoder, lamports, signTransaction } from '@solana/kit';
import { checkRootHome, checkRootStop, type PlannedTransaction } from '@voxsol/allowance';
import { accountData, lamportsOf, setUpBeta, type Beta } from '@voxsol/allowance/testing';
import { expect, it } from 'vitest';
import { guardTransaction, type ExitOperation } from '../src/check/guard';
import { planEmergencyHome, planEmergencyStop } from '../src/plan/exit';
import { compilePlanned } from '../src/tx/compile';

async function land(beta: Beta, operation: ExitOperation, planned: PlannedTransaction) {
  const { svm, main, plan } = beta;
  const compiled = await compilePlanned(planned, {
    blockhash: svm.latestBlockhash(),
    lastValidBlockHeight: svm.getClock().slot + 150n,
  });
  if (!compiled.ok) expect.fail(compiled.code);
  const { bytes, messageBytes, decoded } = compiled.value;
  expect(decoded.version).toBe(0);
  expect(decoded.lookupTables).toEqual([]);
  expect(decoded.signers).toEqual([{ address: main.address, signed: false, writable: true }]);
  const guarded = await guardTransaction(decoded, main.address, plan.accounts.config, operation);
  if (!guarded.ok) expect.fail(guarded.code);
  expect(guarded.value.priorityFee).toBe(10_000n);
  const signed = await signTransaction([main.keyPair], getTransactionDecoder().decode(bytes));
  expect(Uint8Array.from(signed.messageBytes)).toEqual(messageBytes);
  const result = svm.sendTransaction(signed);
  expect(result.constructor.name).toBe('TransactionMetadata');
}

it('leaves exactly the wallet rent when one lamport comes home after emergency Stop', async () => {
  const beta = await setUpBeta({ contacts: 0 });
  const { svm, main, plan } = beta;
  const { config, wallet } = plan.accounts;
  const session = main.address;
  const terms = { config, session, rentClaimer: session };
  const before = Uint8Array.from(accountData(svm, config));
  const stop = planEmergencyStop({ ...terms, roleIds: [1] });
  if (!stop.ok) expect.fail(stop.refusal.code);
  await land(beta, 'stop', stop.value);
  const stopped = Uint8Array.from(accountData(svm, config));
  expect(checkRootStop(before, stopped, [1])).toEqual({ ok: true, value: { kept: [0] } });
  const rentExemptMinimum = svm.minimumBalanceForRentExemption(0n);
  expect(lamportsOf(svm, wallet)).toBe(rentExemptMinimum);
  svm.airdrop(wallet, lamports(1n));
  const mainBefore = lamportsOf(svm, session);
  const home = await planEmergencyHome({
    ...terms,
    tokens: [],
    unwrapSol: false,
    closeTokenAccounts: false,
    walletLamports: lamportsOf(svm, wallet),
    rentExemptMinimum,
  });
  if (!home.ok) expect.fail(home.refusal.code);
  await land(beta, 'home', home.value);
  expect(checkRootHome(stopped, accountData(svm, config))).toEqual({
    ok: true,
    value: { kept: [0] },
  });
  expect(lamportsOf(svm, wallet)).toBe(rentExemptMinimum);
  expect(lamportsOf(svm, session)).toBe(mainBefore + 1n - 15_000n);
});
