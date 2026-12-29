import 'server-only';
import * as z from 'zod';

/** One item of an envelope: its header, and its payload as bytes. */
export interface EnvelopeItem {
  readonly type: string;
  readonly payload: Uint8Array;
}

export interface Envelope {
  readonly header: Readonly<Record<string, unknown>>;
  readonly items: readonly EnvelopeItem[];
}

/** A browser envelope holds one event and little else; more is not ours. */
const MAX_ITEMS = 20;
const NEWLINE = 0x0a;

const ItemHeader = z.looseObject({
  type: z.string(),
  length: z.number().int().nonnegative().optional(),
});

/**
 * Splits a Sentry envelope: a JSON header line, then items, each a JSON
 * header line and a payload that runs to the next newline or, when the
 * header gives a length, for that many bytes. Null when it isn't one.
 */
export function parseEnvelope(body: Uint8Array): Envelope | null {
  const decoder = new TextDecoder();
  let cursor = 0;
  const line = (): Uint8Array => {
    const end = body.indexOf(NEWLINE, cursor);
    const stop = end === -1 ? body.length : end;
    const bytes = body.subarray(cursor, stop);
    cursor = stop + 1;
    return bytes;
  };
  try {
    const header: unknown = JSON.parse(decoder.decode(line()));
    if (typeof header !== 'object' || header === null || Array.isArray(header)) return null;
    const items: EnvelopeItem[] = [];
    while (cursor < body.length && items.length < MAX_ITEMS) {
      const item = ItemHeader.safeParse(JSON.parse(decoder.decode(line())));
      if (!item.success) return null;
      const { type, length } = item.data;
      const payload = length === undefined ? line() : body.subarray(cursor, cursor + length);
      if (length !== undefined) cursor += length + 1;
      items.push({ type, payload });
    }
    return { header: header as Record<string, unknown>, items };
  } catch {
    // A line that isn't JSON: not an envelope.
    return null;
  }
}

/** An envelope with one event, as Sentry reads it. */
export function serializeEventEnvelope(header: Record<string, unknown>, event: unknown): string {
  return [JSON.stringify(header), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join(
    '\n',
  );
}
