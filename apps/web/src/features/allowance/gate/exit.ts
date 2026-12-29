import { isAddress } from '@solana/kit';
import { findSwigWalletAddress } from '@voxsol/allowance';
import * as z from 'zod';
import { TRANSIENT_CODES, type GateCode } from './constants';
import { commitExit, type ExitResult } from './commit';
import { planHome, planPacked, planStop, type PlannedExit } from './plan-exit';
import type { ExitChoices, ExitDeps, ExitFacts } from './types';

const Choices = z.object({ unwrapSol: z.boolean(), closeTokenAccounts: z.boolean() });

async function prepare(facts: ExitFacts, nowMs: number): Promise<GateCode | null> {
  if (!z.number().safeParse(nowMs).success) return 'invalid_input';
  if (!isAddress(facts.session) || !isAddress(facts.account.config)) return 'invalid_input';
  if (facts.account.view.root !== facts.session) return 'fee_payer';
  const wallet = await findSwigWalletAddress(facts.account.config);
  if (facts.balances !== null && wallet !== facts.balances.wallet) return 'wallet_mismatch';
  return null;
}

async function load(read: () => Promise<ExitFacts | null>): Promise<ExitFacts | GateCode> {
  try {
    const facts = await read();
    if (facts === null) return 'chain_unavailable';
    return facts;
  } catch {
    return 'chain_unavailable';
  }
}

type Plan = (facts: ExitFacts) => Promise<PlannedExit>;

async function attempt(facts: ExitFacts, deps: ExitDeps, plan: Plan): Promise<ExitResult> {
  const nowMs = deps.now();
  const problem = await prepare(facts, nowMs);
  if (problem !== null) return { ok: false, code: problem };
  const planned = await plan(facts);
  if (!planned.ok) return planned;
  return commitExit(facts, planned.planned, deps, planned.continues, nowMs);
}

/**
 * One attempt, from a fresh read. Whatever throws is a refusal: an account
 * a stranger made can carry a claimer, say, that no transaction can be
 * compiled with, and a screen waiting on this must hear something.
 */
async function once(
  read: () => Promise<ExitFacts | null>,
  deps: ExitDeps,
  plan: Plan,
): Promise<ExitResult> {
  const facts = await load(read);
  if (typeof facts === 'string') return { ok: false, code: facts };
  try {
    return await attempt(facts, deps, plan);
  } catch {
    return { ok: false, code: 'malformed_transaction' };
  }
}

function withRetry(run: () => Promise<ExitResult>): Promise<ExitResult> {
  return run().then((first) => {
    if (!first.ok && TRANSIENT_CODES.has(first.code)) return run();
    return first;
  });
}

/**
 * Exits sign any `ours` account, including one this app did not create.
 * Swig's CreateV1 does not need the root's signature, so the account being
 * ours is not permission to sign. The simulation is what allows it.
 * Each attempt starts by reading the account and its balances again.
 */
export function gateStop(
  read: () => Promise<ExitFacts | null>,
  deps: ExitDeps,
): Promise<ExitResult> {
  return withRetry(() => once(read, deps, (facts) => planStop(facts)));
}

export function gateMoveHome(
  read: () => Promise<ExitFacts | null>,
  choices: ExitChoices,
  deps: ExitDeps,
): Promise<ExitResult> {
  if (!Choices.safeParse(choices).success) {
    return Promise.resolve({ ok: false, code: 'invalid_input' });
  }
  return withRetry(() => once(read, deps, (facts) => planHome(facts, choices)));
}

export function gateStopAndHome(
  read: () => Promise<ExitFacts | null>,
  choices: ExitChoices,
  deps: ExitDeps,
): Promise<ExitResult> {
  if (!Choices.safeParse(choices).success) {
    return Promise.resolve({ ok: false, code: 'invalid_input' });
  }
  return withRetry(() => once(read, deps, (facts) => planPacked(facts, choices)));
}
