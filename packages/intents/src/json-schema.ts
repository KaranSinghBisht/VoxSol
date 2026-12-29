import * as z from 'zod';
import { INTENT_SCHEMAS, type IntentType } from './intents';

export type IntentJsonSchema = z.core.JSONSchema.BaseSchema;

/**
 * Keywords that Claude's strict tool use does not accept. They are dropped
 * from the JSON Schema only: parsing the tool input with `Intent` still
 * enforces every one of them, so always parse before acting.
 */
const UNSUPPORTED_KEYWORDS = [
  '$schema',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
] as const;

function stripUnsupported(jsonSchema: IntentJsonSchema): void {
  for (const keyword of UNSUPPORTED_KEYWORDS) {
    Reflect.deleteProperty(jsonSchema, keyword);
  }
}

function toStrictToolSchema(schema: z.ZodType): IntentJsonSchema {
  const jsonSchema = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    unrepresentable: 'throw',
    override: (ctx) => {
      stripUnsupported(ctx.jsonSchema);
    },
  });
  stripUnsupported(jsonSchema);
  return jsonSchema;
}

function buildIntentJsonSchemas(): Record<IntentType, IntentJsonSchema> {
  const entries = INTENT_SCHEMAS.map((schema) => [
    schema.shape.type.value,
    toStrictToolSchema(schema),
  ]);
  return Object.fromEntries(entries) as Record<IntentType, IntentJsonSchema>;
}

/**
 * One JSON Schema per intent, shaped for strict tool use: every object has
 * `additionalProperties: false` and lists all of its properties as required.
 * Each schema includes the `type` constant, so a tool input parses directly
 * with `Intent`.
 */
export const INTENT_JSON_SCHEMAS: Readonly<Record<IntentType, IntentJsonSchema>> =
  Object.freeze(buildIntentJsonSchemas());
