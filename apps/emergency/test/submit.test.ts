import {
  address,
  blockhash,
  generateKeyPairSigner,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
  type KeyPairSigner,
} from '@solana/kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { refusedPhase } from '../src/page/final';
import { blankModel, type Lang } from '../src/page/model';
import { planEmergencyStop } from '../src/plan/exit';
import { compilePlanned, type Compiled } from '../src/tx/compile';
import { statusText } from '../src/view/render';
import type { SessionAccount } from '../src/wallet/session';
import { submitTransaction } from '../src/wallet/submit';

const CONFIG = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const BLOCKHASH = blockhash('11111111111111111111111111111111');

let main: KeyPairSigner;
let compiled: Compiled;

beforeAll(async () => {
  main = await generateKeyPairSigner();
  const planned = planEmergencyStop({
    config: CONFIG,
    session: main.address,
    roleIds: [1],
    rentClaimer: null,
  });
  if (!planned.ok) throw new Error(planned.refusal.code);
  const built = await compilePlanned(planned.value, {
    blockhash: BLOCKHASH,
    lastValidBlockHeight: 10n,
  });
  if (!built.ok) throw new Error(built.code);
  compiled = built.value;
});

type Submitted = Awaited<ReturnType<typeof submitTransaction>>;
type Method = (input: { transaction: Uint8Array }) => Promise<unknown>;

function sessionWith(features: Record<string, unknown>): SessionAccount {
  return {
    walletName: 'Test',
    address: main.address,
    account: {},
    wallet: { features } as unknown as SessionAccount['wallet'],
  };
}

async function signedBy(bytes: Uint8Array): Promise<Uint8Array> {
  const signed = await partiallySignTransaction(
    [main.keyPair],
    getTransactionDecoder().decode(bytes),
  );
  return Uint8Array.from(getTransactionEncoder().encode(signed));
}

/** A wallet that signs and leaves the sending to the page. */
function signsOnly(signTransaction: Method): SessionAccount {
  return sessionWith({ 'solana:signTransaction': { signTransaction } });
}

/** A wallet that signs and sends by itself. */
function signsAndSends(signAndSendTransaction: Method): SessionAccount {
  return sessionWith({ 'solana:signAndSendTransaction': { signAndSendTransaction } });
}

const signs: Method = async ({ transaction }) => [
  { signedTransaction: await signedBy(transaction) },
];

function submit(
  session: SessionAccount,
  send: (wire: string) => Promise<string | null> = () => Promise.reject(new Error('unused')),
): Promise<Submitted> {
  return submitTransaction({ session, compiled, send });
}

/** The words on the page once the submit has ended without a follow. */
function words(result: Submitted, lang: Lang = 'en'): string {
  if (result.ok) throw new Error('it was sent');
  return statusText({ ...blankModel(), lang, phase: refusedPhase(result) }) ?? '';
}

async function realSignature(): Promise<string> {
  const sent = await submit(
    signsAndSends(async ({ transaction }) => {
      const signed = await signedBy(transaction);
      return [{ signature: signed.slice(1, 65) }];
    }),
  );
  if (!sent.ok) throw new Error(sent.code);
  return sent.value;
}

describe('a wallet that only signs', () => {
  it('says it was signed, with the signature, when the node does not answer the send', async () => {
    const result = await submit(signsOnly(signs), () => Promise.resolve(null));
    const signature = await realSignature();
    const said = words(result);
    expect(said).not.toContain('Nothing was signed');
    expect(said).toContain('Your wallet signed this');
    expect(said).toContain('may or may not have gone through');
    expect(said).toContain('two minutes');
    expect(said).toContain(signature);
    const hindi = words(result, 'hi');
    expect(hindi).not.toContain('कुछ हस्ताक्षर नहीं हुआ');
    expect(hindi).toContain('दो मिनट');
    expect(hindi).toContain(signature);
  });

  it('says the same when the node answers with a signature that is not this one', async () => {
    const result = await submit(signsOnly(signs), () => Promise.resolve('another'));
    expect(words(result)).not.toContain('Nothing was signed');
    expect(words(result)).toContain(await realSignature());
  });

  it('follows the signature when the node takes it', async () => {
    const signature = await realSignature();
    const result = await submit(signsOnly(signs), () => Promise.resolve(signature));
    expect(result).toEqual({ ok: true, value: signature });
  });

  it('sends nothing when the wallet refuses or changes the transaction', async () => {
    let sends = 0;
    const send = () => {
      sends += 1;
      return Promise.resolve(null);
    };
    const refused = await submit(
      signsOnly(() => Promise.reject(new Error('no'))),
      send,
    );
    expect(words(refused)).toBe('The wallet did not sign. Nothing was sent.');
    const unsigned = await submit(
      signsOnly(({ transaction }) => Promise.resolve([{ signedTransaction: transaction }])),
      send,
    );
    expect(words(unsigned)).toContain('It was not sent.');
    const garbage = await submit(
      signsOnly(() => Promise.resolve([{ signedTransaction: Uint8Array.of(1, 2, 3) }])),
      send,
    );
    expect(words(garbage)).toContain('It was not sent.');
    expect(sends).toBe(0);
  });
});

describe('a wallet that signs and sends', () => {
  it('says nothing was sent only when the person refused in the wallet', async () => {
    for (const code of [4001, 4001000]) {
      const refusal = Object.assign(new Error('User rejected the request.'), { code });
      const result = await submit(signsAndSends(() => Promise.reject(refusal)));
      expect(words(result)).toBe('The wallet did not sign. Nothing was sent.');
    }
  });

  it('does not say nothing was sent after an error that is not a refusal', async () => {
    const failures: Method[] = [
      () => Promise.reject(new Error('Request timed out')),
      () => Promise.resolve([]),
      () => Promise.resolve([{ signature: Uint8Array.of(1) }]),
    ];
    for (const failure of failures) {
      const said = words(await submit(signsAndSends(failure)));
      expect(said).not.toContain('Nothing was sent');
      expect(said).toContain('may or may not have gone through');
      expect(said).toContain('two minutes');
    }
  });
});
