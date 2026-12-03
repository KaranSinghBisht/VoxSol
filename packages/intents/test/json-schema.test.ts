import { describe, expect, it } from 'vitest';
import {
  INTENT_JSON_SCHEMAS,
  INTENT_SCHEMAS,
  Intent,
  UNKNOWN_REASONS,
  type IntentJsonSchema,
} from '../src/index';

/** The JSON Schema keywords strict tool use accepts that these schemas may use. Anything else fails. */
const ALLOWED_KEYWORDS = [
  'type',
  'properties',
  'required',
  'additionalProperties',
  'description',
  'const',
  'enum',
];

function collectObjects(
  schema: IntentJsonSchema,
  found: IntentJsonSchema[] = [],
): IntentJsonSchema[] {
  if (schema.type === 'object') found.push(schema);
  for (const child of Object.values(schema.properties ?? {})) {
    if (typeof child === 'object') collectObjects(child, found);
  }
  return found;
}

/** Every keyword used by this schema node or any node nested under `properties`. */
function collectKeywords(schema: IntentJsonSchema, found = new Set<string>()): Set<string> {
  for (const keyword of Object.keys(schema)) found.add(keyword);
  for (const child of Object.values(schema.properties ?? {})) {
    if (typeof child === 'object') collectKeywords(child, found);
  }
  return found;
}

describe('INTENT_JSON_SCHEMAS', () => {
  const entries = Object.entries(INTENT_JSON_SCHEMAS);

  it('has one schema per intent', () => {
    const types = INTENT_SCHEMAS.map((schema) => schema.shape.type.value);
    expect(Object.keys(INTENT_JSON_SCHEMAS).sort()).toEqual([...types].sort());
  });

  it.each(entries)('%s pins its type as a constant', (type, schema) => {
    expect(schema.properties?.type).toMatchObject({ const: type });
    expect(schema.description).toBeTruthy();
  });

  it.each(entries)('%s closes every object and requires every property', (_type, schema) => {
    for (const object of collectObjects(schema)) {
      expect(object.additionalProperties).toBe(false);
      expect([...(object.required ?? [])].sort()).toEqual(
        Object.keys(object.properties ?? {}).sort(),
      );
    }
  });

  it.each(entries)('%s uses only allowed keywords', (_type, schema) => {
    const unexpected = [...collectKeywords(schema)].filter((k) => !ALLOWED_KEYWORDS.includes(k));
    expect(unexpected).toEqual([]);
  });

  it('offers the model a closed list of unknown reasons, not free text', () => {
    expect(INTENT_JSON_SCHEMAS.unknown.properties?.reason).toMatchObject({
      type: 'string',
      enum: [...UNKNOWN_REASONS],
    });
  });

  it('describes a send intent exactly', () => {
    expect(INTENT_JSON_SCHEMAS.send).toMatchObject({
      type: 'object',
      required: ['type', 'contact', 'token', 'amount'],
      additionalProperties: false,
      properties: {
        type: { type: 'string', const: 'send' },
        contact: { type: 'string' },
        token: { type: 'string', enum: ['SOL', 'USDC', 'USDT'] },
        amount: {
          type: 'object',
          required: ['value', 'unit'],
          additionalProperties: false,
          properties: {
            value: { type: 'string' },
            unit: { type: 'string', enum: ['token', 'inr', 'usd'] },
          },
        },
      },
    });
  });

  it('leaves the dropped limits to the zod parse', () => {
    for (const value of ['-5', '1e100', '0', `0.${'1'.repeat(19)}`]) {
      const input = { type: 'swap', from: 'SOL', to: 'USDC', amount: { value, unit: 'token' } };
      expect(Intent.safeParse(input).success).toBe(false);
    }
  });

  it('tells the model to write the amount as a decimal string', () => {
    const amount = INTENT_JSON_SCHEMAS.swap.properties?.amount;
    const value = typeof amount === 'object' ? amount.properties?.value : undefined;
    expect(value).toMatchObject({ type: 'string' });
    expect(typeof value === 'object' ? value.description : undefined).toMatch(/"0\.5"/);
  });
});
