import type { Address } from '@solana/kit';
import {
  decodeSwigState,
  findSwigWalletAddress,
  WRAPPED_SOL_MINT,
  type ExpectedHome,
  type ExpectedStop,
  type PlannedEffect,
} from '@voxsol/allowance';
import { accountState, isUnopened, type RawAccount } from '@voxsol/solana/observe';
import { MAX_PRIORITY_FEE } from '../budget';
import { fail, pass, type Check } from '../codes';
import { destinationsAreHome } from '../check/destinations';

/** Rent from a stop must come to the connected wallet. A null claimer means the wallet. */
export function stopRentTo(data: Uint8Array, session: Address): Check<Address> {
  try {
    const claimer = decodeSwigState(data).rentClaimer ?? session;
    if (claimer !== session) return fail('money_elsewhere');
    return pass(claimer);
  } catch {
    return fail('malformed_transaction');
  }
}

export async function expectedStop(
  config: Address,
  session: Address,
  data: Uint8Array,
): Promise<Check<ExpectedStop>> {
  const rent = stopRentTo(data, session);
  if (!rent.ok) return rent;
  const wallet = await findSwigWalletAddress(config);
  return pass({
    kind: 'stop',
    main: session,
    config,
    wallet,
    maxPriorityFeeLamports: MAX_PRIORITY_FEE,
    rentClaimer: rent.value,
  });
}

function rentDue(existing: RawAccount | null, exempt: bigint): bigint {
  if (existing !== null && !isUnopened(accountState(existing))) return 0n;
  const sitting = existing?.lamports ?? 0n;
  const due = exempt - sitting;
  return due > 0n ? due : 0n;
}

interface HomeParts {
  readonly tokens: ExpectedHome['tokens'][number][];
  readonly closes: ExpectedHome['closes'][number][];
  readonly opens: ExpectedHome['opens'][number][];
  solHome: bigint;
}

function pushEffect(
  effect: PlannedEffect,
  parts: HomeParts,
  before: ReadonlyMap<Address, RawAccount | null>,
  tokenRent: bigint,
): void {
  if (effect.kind === 'move_token') {
    parts.tokens.push({
      mint: effect.mint,
      amount: effect.amount,
      from: effect.from,
      to: effect.to,
    });
  } else if (effect.kind === 'close_token_account') {
    parts.closes.push({ account: effect.account, mint: effect.mint });
  } else if (effect.kind === 'unwrap_sol') {
    parts.closes.push({ account: effect.account, mint: WRAPPED_SOL_MINT });
  } else if (effect.kind === 'move_sol') {
    parts.solHome = effect.lamports;
  } else if (effect.kind === 'open_token_account') {
    parts.opens.push({
      account: effect.account,
      mint: effect.mint,
      rentLamports: rentDue(before.get(effect.account) ?? null, tokenRent),
    });
  }
}

export async function expectedHome(
  effects: readonly PlannedEffect[],
  config: Address,
  session: Address,
  rentExemptMinimum: bigint,
  tokenRent: bigint,
  before: ReadonlyMap<Address, RawAccount | null>,
): Promise<Check<ExpectedHome>> {
  const wallet = await destinationsAreHome(effects, session, config);
  if (!wallet.ok) return wallet;
  const parts: HomeParts = { tokens: [], closes: [], opens: [], solHome: 0n };
  for (const effect of effects) pushEffect(effect, parts, before, tokenRent);
  return pass({
    kind: 'home',
    main: session,
    config,
    wallet: wallet.value,
    maxPriorityFeeLamports: MAX_PRIORITY_FEE,
    rentExemptMinimum,
    solHome: parts.solHome,
    tokens: parts.tokens,
    closes: parts.closes,
    opens: parts.opens,
  });
}

/** Rent the wallet pays to open an account that is not open yet. */
export function openingRent(existing: RawAccount | null, exempt: bigint): bigint {
  return rentDue(existing, exempt);
}
