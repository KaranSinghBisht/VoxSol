/**
 * The same rehearsal for sends: the server's plan on Helius, then the
 * browser's preparation on its own Solana node, to the sentence the user
 * would approve. Nothing is signed or sent.
 */
import { address } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import { checkTransaction } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import { createBrowserChain } from '@/features/chain/browser-chain';
import { DEFAULT_SOLANA_RPC_URLS } from '@/features/chain/endpoints';
import { PlanResponse } from '@/features/send/contract';
import { lifeBoundOn } from '@/features/send/life-bound';
import { prepareFromPlan } from '@/features/send/prepare-send';
import { liveChain, livePrices } from '@/features/send/server/live-deps';
import { planSend } from '@/features/send/server/plan';
import { MemoryStore } from '@/features/send/test/memory-store';
import { clear, say, serverWords, USER, WALLET } from './support';

/** Another public wallet of an exchange's, as the contact. */
const CONTACT = {
  id: '00000000-0000-4000-8000-00000000000a',
  name: 'Rehearsal',
  address: address('FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5'),
};
const SENDS: readonly (readonly [string, TokenSymbol])[] = [
  ['0.001', 'SOL'],
  ['1.5', 'USDC'],
];

const server = serverWords();

async function prepared(value: string, token: TokenSymbol): Promise<string> {
  const amount = { value, unit: 'token' as const };
  const answer = await planSend(
    USER,
    {
      intent: { type: 'send', contact: CONTACT.name, token, amount },
      wallet: WALLET,
      bookChange: 1,
      language: 'en',
    },
    {
      store: new MemoryStore({ change: 1, contacts: [CONTACT] }, Date.now),
      chain: liveChain(process.env, AbortSignal.timeout(60_000), server.log),
      screen: clear,
      prices: () => livePrices(process.env),
      clock: Date.now,
      computeUnitPrice: 0n,
      log: server.log,
    },
  );
  const words = server.taken();
  if (!answer.ok) throw new Error(`The server refused: ${JSON.stringify(answer.body)} ${words}`);
  const chain = createBrowserChain([...DEFAULT_SOLANA_RPC_URLS]);
  const choice = { contact: CONTACT, token, amount };
  const outcome = await prepareFromPlan(choice, PlanResponse.parse(answer.value), 'en', {
    wallet: WALLET,
    check: (wire, approval) => checkTransaction(wire, approval, chain.check),
    lifeBound: lifeBoundOn(chain),
    now: Date.now,
  });
  if (!outcome.ok) throw new Error(`The browser refused: ${JSON.stringify(outcome.refusal)}`);
  return outcome.send.preview.text;
}

describe('a send, up to the passkey', () => {
  it.each(SENDS)('%s %s', async (value, token) => {
    const text = await prepared(value, token);
    say(`  ${text}`);
    expect(text).toContain(`${value} ${token}`);
  });
});
