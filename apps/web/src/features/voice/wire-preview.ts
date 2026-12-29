import { MAX_CONTACT_NAME_LENGTH } from '@voxsol/intents/contact-name';
import type { BalanceDiff, Counterparty, Valuation } from '@voxsol/spoken-preview';
import * as z from 'zod';

/**
 * A preview's structured content as JSON: the same fields the screen's
 * preview is built from (a @voxsol/spoken-preview BalanceDiff), with base
 * units as decimal strings. The speak route rebuilds the sentence from
 * these with the library, so no sentence ever comes from the browser.
 * Shared by the browser and the server: no server-only import here.
 */

const BaseUnits = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
/** A mint or a contact's address: base58, the length of a Solana address. The library checks more. */
const Base58Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

const WireValuation = z
  .strictObject({
    amount: z.number().min(0).max(1e15),
    currency: z.literal('INR'),
  })
  .nullable();

/** What a venue may be called: it is spoken, so it is never free text. */
export const SPOKEN_VENUES = ['Jupiter', 'Jupiter Ultra'] as const;

const WireCounterparty = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('contact'),
    name: z.string().min(1).max(MAX_CONTACT_NAME_LENGTH),
    address: Base58Address,
  }),
  z.strictObject({ kind: z.literal('swap'), venue: z.enum(SPOKEN_VENUES) }),
]);

const WireMovement = z.discriminatedUnion('direction', [
  z.strictObject({
    direction: z.literal('out'),
    mint: Base58Address,
    baseUnits: BaseUnits,
    value: WireValuation,
    counterparty: WireCounterparty,
  }),
  z.strictObject({
    direction: z.literal('in'),
    mint: Base58Address,
    baseUnits: BaseUnits,
    value: WireValuation,
  }),
]);

export const WirePreview = z.strictObject({
  movements: z.array(WireMovement).min(1).max(4),
  networkFee: z.strictObject({ lamports: BaseUnits, value: WireValuation }),
  routingFee: z
    .strictObject({ mint: Base58Address, baseUnits: BaseUnits, value: WireValuation })
    .optional(),
  accountDeposit: z
    .strictObject({
      lamports: BaseUnits,
      value: WireValuation,
      holder: z.enum(['recipient', 'you']),
      mint: Base58Address,
    })
    .optional(),
});
export type WirePreview = z.infer<typeof WirePreview>;

function wireValue(value: Valuation | null): WirePreview['networkFee']['value'] {
  return value === null ? null : { amount: value.amount, currency: value.currency };
}

function wireCounterparty(counterparty: Counterparty) {
  return counterparty.kind === 'contact'
    ? { kind: 'contact' as const, name: counterparty.name, address: counterparty.address }
    : { kind: 'swap' as const, venue: counterparty.venue as (typeof SPOKEN_VENUES)[number] };
}

/** The browser's side: the diff the screen's preview came from, as JSON for the speak route. */
export function toWirePreview(diff: BalanceDiff): WirePreview {
  return {
    movements: diff.movements.map((movement) =>
      movement.direction === 'out'
        ? {
            direction: 'out',
            mint: movement.mint,
            baseUnits: movement.baseUnits.toString(),
            value: wireValue(movement.value),
            counterparty: wireCounterparty(movement.counterparty),
          }
        : {
            direction: 'in',
            mint: movement.mint,
            baseUnits: movement.baseUnits.toString(),
            value: wireValue(movement.value),
          },
    ),
    networkFee: {
      lamports: diff.networkFee.lamports.toString(),
      value: wireValue(diff.networkFee.value),
    },
    ...(diff.routingFee === undefined
      ? {}
      : {
          routingFee: {
            mint: diff.routingFee.mint,
            baseUnits: diff.routingFee.baseUnits.toString(),
            value: wireValue(diff.routingFee.value),
          },
        }),
    ...(diff.accountDeposit === undefined
      ? {}
      : {
          accountDeposit: {
            lamports: diff.accountDeposit.lamports.toString(),
            value: wireValue(diff.accountDeposit.value),
            holder: diff.accountDeposit.holder,
            mint: diff.accountDeposit.mint,
          },
        }),
  };
}

/** The server's side: the JSON back into the diff the library reads, base units as bigints. */
export function fromWirePreview(wire: WirePreview): BalanceDiff {
  return {
    movements: wire.movements.map((movement) =>
      movement.direction === 'out'
        ? { ...movement, baseUnits: BigInt(movement.baseUnits) }
        : { ...movement, baseUnits: BigInt(movement.baseUnits) },
    ),
    networkFee: { lamports: BigInt(wire.networkFee.lamports), value: wire.networkFee.value },
    ...(wire.routingFee === undefined
      ? {}
      : { routingFee: { ...wire.routingFee, baseUnits: BigInt(wire.routingFee.baseUnits) } }),
    ...(wire.accountDeposit === undefined
      ? {}
      : {
          accountDeposit: {
            ...wire.accountDeposit,
            lamports: BigInt(wire.accountDeposit.lamports),
          },
        }),
  };
}
