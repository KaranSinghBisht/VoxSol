import 'server-only';
import { SPEND_RULES } from '@voxsol/db';
import * as z from 'zod';
import { exchange, type ProviderResult } from '@/features/voice/server/sarvam-client';
import type { AskConfig } from './ask-config';
import { ASK_PROMPT, ASK_TOOLS } from './ask-prompt';

/** Sarvam's chat completions, from its reference on 15 Dec 2026. Same key and header as voice. */
export const SARVAM_CHAT_URL = 'https://api.sarvam.ai/v2/chat/completions';
export const ASK_MODEL = 'sarvam-105b';
/** Tools, schemas and prompt measure about 2,400 tokens; this leaves room. */
export const PROMPT_TOKENS = 3_000;
export const ANSWER_TOKENS = 300;
/** The model answers in about half a second; past this Ask says it didn't understand. */
export const ASK_TIMEOUT_MS = 6_000;
const MAX_ANSWER_BYTES = 32_000;

/** What the model called, as it sent it (unchecked), and the tokens Sarvam counted. */
export interface ModelAnswer {
  readonly intent: unknown;
  readonly tokens: number;
}

export interface AskModel {
  readonly read: (text: string, signal: AbortSignal) => Promise<ProviderResult<ModelAnswer>>;
}

const ChatAnswer = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          tool_calls: z
            .array(z.object({ function: z.object({ arguments: z.string() }) }))
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z.object({ total_tokens: z.number().int().min(1) }),
});

/** One tool call's arguments, unchecked. Null for no call, or more than one: nothing is picked. */
function onlyCall(answer: z.infer<typeof ChatAnswer>): unknown {
  const calls = answer.choices[0]?.message.tool_calls ?? [];
  const [call] = calls;
  if (calls.length !== 1 || call === undefined) return null;
  try {
    return JSON.parse(call.function.arguments) as unknown;
  } catch {
    return null;
  }
}

export function readModelAnswer(text: string): ModelAnswer | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = ChatAnswer.safeParse(body);
  if (!parsed.success) return null;
  return { intent: onlyCall(parsed.data), tokens: parsed.data.usage.total_tokens };
}

/** The most one call can use: the fixed prompt, the words (a token is at least one byte) and the answer. */
export function reservedTokens(text: string): number {
  const most = PROMPT_TOKENS + new TextEncoder().encode(text).length + ANSWER_TOKENS;
  return Math.min(most, SPEND_RULES.llmMaxTokens);
}

/**
 * `reasoning_effort: 'none'` on purpose: on 15 Dec it read 103 of the 160
 * test commands exactly, and 'low' only 65.
 */
function chatBody(text: string): string {
  return JSON.stringify({
    model: ASK_MODEL,
    temperature: 0,
    max_tokens: ANSWER_TOKENS,
    reasoning_effort: 'none',
    tool_choice: 'required',
    parallel_tool_calls: false,
    tools: ASK_TOOLS,
    messages: [
      { role: 'system', content: ASK_PROMPT },
      { role: 'user', content: text },
    ],
  });
}

export function createAskModel(config: AskConfig, fetchImpl: typeof fetch = fetch): AskModel {
  return {
    read: (text, signal) =>
      exchange(
        fetchImpl,
        {
          url: SARVAM_CHAT_URL,
          init: {
            headers: {
              'api-subscription-key': config.sarvamKey,
              'content-type': 'application/json',
            },
            body: chatBody(text),
          },
          maxBytes: MAX_ANSWER_BYTES,
        },
        readModelAnswer,
        signal,
        ASK_TIMEOUT_MS,
      ),
  };
}
