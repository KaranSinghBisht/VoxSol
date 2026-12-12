import { AMOUNT_UNITS, TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents';

export type AmountUnit = (typeof AMOUNT_UNITS)[number];
/** Claude is the only client name the screen repeats. */
export type Who = 'claude' | 'app';

export type AskFields =
  | {
      readonly kind: 'send';
      readonly contactName: string;
      readonly contactAddress: string;
      readonly token: TokenSymbol;
      readonly amount: string;
      readonly unit: AmountUnit;
    }
  | {
      readonly kind: 'swap';
      readonly from: TokenSymbol;
      readonly to: TokenSymbol;
      readonly amount: string;
      readonly unit: AmountUnit;
    };

export type Standing = 'asked' | 'changed' | 'gone' | 'spent' | 'answered' | 'expired';

/** The open ask. `origin` is what was asked. `current` is what the form shows now. */
export interface ReviewLink {
  readonly userId: string;
  readonly requestId: string;
  readonly who: Who;
  readonly origin: AskFields;
  readonly current: AskFields;
  readonly standing: Standing;
}

export type Settlement = 'linked' | 'gone' | 'retry' | 'answered' | 'expired';

export type ReviewAction = 'open' | 'edit' | 'expire' | 'press' | 'settle';

export interface ReviewEffects {
  readonly plan: boolean;
  readonly fetchQuote: boolean;
  readonly openSheet: boolean;
}

export function isTokenSymbol(value: string): value is TokenSymbol {
  return TOKEN_SYMBOLS.some((symbol) => symbol === value);
}

export function isAmountUnit(value: string): value is AmountUnit {
  return AMOUNT_UNITS.some((unit) => unit === value);
}

/** The id travels only while the fields still say what the request said. */
export function fieldsMatch(origin: AskFields, current: AskFields): boolean {
  if (origin.kind !== current.kind) return false;
  if (origin.kind === 'send' && current.kind === 'send') return sendMatches(origin, current);
  if (origin.kind === 'swap' && current.kind === 'swap') return swapMatches(origin, current);
  return false;
}

function sendMatches(
  origin: Extract<AskFields, { kind: 'send' }>,
  current: Extract<AskFields, { kind: 'send' }>,
): boolean {
  return (
    origin.contactName === current.contactName &&
    origin.contactAddress === current.contactAddress &&
    origin.token === current.token &&
    origin.unit === current.unit &&
    origin.amount.trim() === current.amount.trim()
  );
}

function swapMatches(
  origin: Extract<AskFields, { kind: 'swap' }>,
  current: Extract<AskFields, { kind: 'swap' }>,
): boolean {
  return (
    origin.from === current.from &&
    origin.to === current.to &&
    origin.unit === current.unit &&
    origin.amount.trim() === current.amount.trim()
  );
}

/** Fixed key order, so two equal asks share a signature. Amounts are compared trimmed. */
export function fieldSignature(fields: AskFields): string {
  if (fields.kind === 'send') {
    return JSON.stringify({
      kind: 'send',
      contactName: fields.contactName,
      contactAddress: fields.contactAddress,
      token: fields.token,
      amount: fields.amount.trim(),
      unit: fields.unit,
    });
  }
  return JSON.stringify({
    kind: 'swap',
    from: fields.from,
    to: fields.to,
    amount: fields.amount.trim(),
    unit: fields.unit,
  });
}

export function openReview(
  userId: string,
  requestId: string,
  who: Who,
  fields: AskFields,
): ReviewLink {
  return { userId, requestId, who, origin: fields, current: fields, standing: 'asked' };
}

/**
 * The first edit that changes a field drops the id for good: the payment is
 * the user's own from then on, even if they put the asked value back.
 * Changed, gone and spent stay as they are.
 */
export function editReview(link: ReviewLink, current: AskFields): ReviewLink {
  if (link.standing !== 'asked') return { ...link, current };
  const standing = fieldsMatch(link.origin, current) ? 'asked' : 'changed';
  return { ...link, current, standing };
}

/** Null unless the ask still stands untouched and the form matches it exactly. */
export function requestIdFor(link: ReviewLink | null, fields: AskFields): string | null {
  if (link === null || link.standing !== 'asked') return null;
  if (!fieldsMatch(link.origin, fields)) return null;
  return link.requestId;
}

/** A linked plan is forgotten. Answered, expired and gone stay on the form, with no id. */
export function settlePlan(link: ReviewLink, settlement: Settlement): ReviewLink {
  if (settlement === 'linked') return { ...link, standing: 'spent' };
  if (settlement === 'retry') return link;
  return { ...link, standing: settlement };
}

/** The ask ran out while the form was open. The fields stay so the user can continue by hand. */
export function expireReview(link: ReviewLink): ReviewLink {
  if (link.standing === 'spent') return link;
  return { ...link, standing: 'expired' };
}

export type NoteKey =
  'noteAsked' | 'noteAskedApp' | 'noteChanged' | 'noteGone' | 'noteAnswered' | 'noteRanOut';

/** No line once the id is spent. Answered must not invite paying the same ask again. */
export function noteKey(link: ReviewLink | null): NoteKey | null {
  if (link === null || link.standing === 'spent') return null;
  if (link.standing === 'gone') return 'noteGone';
  if (link.standing === 'answered') return 'noteAnswered';
  if (link.standing === 'expired') return 'noteRanOut';
  if (link.standing === 'changed') return 'noteChanged';
  return link.who === 'claude' ? 'noteAsked' : 'noteAskedApp';
}

/**
 * Opening, editing, expiring, or settling a review does not plan, quote, or
 * open the sheet. Only the form's own button does, and even that only plans:
 * the sheet is the existing flow, after the plan returns.
 */
export function reviewEffects(action: ReviewAction): ReviewEffects {
  return { plan: action === 'press', fetchQuote: false, openSheet: false };
}

/** Another user's ask is not this screen's. Signing out drops it. */
export function reviewForUser(link: ReviewLink | null, userId: string | null): ReviewLink | null {
  if (link === null || userId === null || link.userId !== userId) return null;
  return link;
}
