import { address, isAddress, type Address } from '@solana/kit';
import { planSetup, type SetupInput } from '@voxsol/allowance';
import { PASSKEY_COMPUTE } from '../gate/constants';
import {
  CAP_PAISE,
  DEVICE_FLOAT_LAMPORTS,
  HEADROOM_BPS,
  sizeAllowance,
  splitEvenly,
  WINDOW_SLOTS,
  type SizedAllowance,
  type SolFeed,
} from '../sizing';
import { configBytesOf } from './config-bytes';

/**
 * A stand-in for the device key: 32 bytes of 1, a plain address that is
 * neither a program nor the wallet (the plan refuses a device that is the
 * same key). The plan pays the fee float to it, so it is writable: a
 * program's address, such as the System Program's, makes the plan throw,
 * which once hid the amount field on every device.
 */
const SHAPE_DEVICE = address('4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi');
const SHAPE_ID = new Uint8Array(32);

function ownersOf(contactKey: string): readonly Address[] | null {
  if (contactKey === '') return [];
  const owners: Address[] = [];
  for (const item of contactKey.split('\n')) {
    if (!isAddress(item)) return null;
    owners.push(item);
  }
  return owners.length > 3 ? null : owners;
}

function tokenFunding(sized: SizedAllowance): SetupInput['funding']['tokens'] {
  const tokens: SetupInput['funding']['tokens'] = [];
  for (const token of sized.tokens) {
    if (token.symbol === 'SOL') continue;
    tokens.push({ mint: token.mint, decimals: token.decimals, amount: 1n });
  }
  return tokens;
}

function payOf(owners: readonly Address[], sized: SizedAllowance): SetupInput['pay'] | null {
  const recipients: NonNullable<SetupInput['pay']>['recipients'] = [];
  for (const symbol of ['USDC', 'USDT'] as const) {
    const token = sized.tokens.find((item) => item.symbol === symbol);
    if (token === undefined) return null;
    const shares = splitEvenly(token.payTotal, owners.length);
    for (let index = 0; index < owners.length; index += 1) {
      const owner = owners[index];
      const perWindow = shares[index];
      if (owner === undefined || perWindow === undefined || perWindow <= 0n) return null;
      recipients.push({ owner, mint: token.mint, perWindow });
    }
  }
  return recipients.length === 0 ? null : { windowSlots: WINDOW_SLOTS, recipients };
}

function shapeInput(
  wallet: string,
  owners: readonly Address[],
  quote: number,
  sol: SolFeed,
): SetupInput | null {
  if (!isAddress(wallet) || wallet === SHAPE_DEVICE) return null;
  const sized = sizeAllowance(quote, sol, owners.length > 0);
  if (!sized.ok) return null;
  const pay = owners.length === 0 ? null : payOf(owners, sized.value);
  if (owners.length > 0 && pay === null) return null;
  return {
    main: wallet,
    device: SHAPE_DEVICE,
    id: SHAPE_ID,
    mints: sized.value.tokens.map((token) => token.mint),
    funding: {
      wrapLamports: 1n,
      tokens: tokenFunding(sized.value),
      deviceFloatLamports: DEVICE_FLOAT_LAMPORTS,
    },
    trade: {
      windowSlots: WINDOW_SLOTS,
      caps: sized.value.tokens.map((token) => ({
        mint: token.mint,
        perWindow: token.tradeTotal,
      })),
    },
    pay,
    budget: {
      capMinor: CAP_PAISE,
      headroomBps: HEADROOM_BPS,
      trade: [...sized.value.trade],
      pay: [...sized.value.pay],
    },
    computeBudget: PASSKEY_COMPUTE,
  };
}

/**
 * Bytes and transaction count for the amount field. One lamport of each
 * funded movement is enough: a zero amount drops instructions and can pack
 * a role into an earlier transaction, which would keep too little back.
 */
export async function fieldShape(
  wallet: string,
  contactKey: string,
  quote: number,
  sol: SolFeed,
): Promise<{ readonly bytes: number; readonly transactions: number } | null> {
  try {
    const owners = ownersOf(contactKey);
    if (owners === null) return null;
    const input = shapeInput(wallet, owners, quote, sol);
    if (input === null) return null;
    const planned = await planSetup(input);
    if (!planned.ok) return null;
    return {
      bytes: configBytesOf(planned.value.transactions),
      transactions: planned.value.transactions.length,
    };
  } catch {
    return null;
  }
}
