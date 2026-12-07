import {
  getBase58Decoder,
  getBase58Encoder,
  getBase64Decoder,
  getBase64Encoder,
} from '@solana/kit';
import type { Clock } from '../../src/jupiter/clock';
import type { Transport, TransportRequest, TransportResponse } from '../../src/jupiter/transport';

/** A placeholder address: 32 bytes all equal to `n`. Obviously not a real wallet. */
export function placeholderAddress(n: number): string {
  return getBase58Decoder().decode(new Uint8Array(32).fill(n));
}

export interface SlotSpec {
  readonly address: string;
  readonly signed: boolean;
}

/**
 * A minimal v0 wire transaction, base64: the signature slots, then a
 * message with those signers as its first accounts, a placeholder
 * blockhash and no instructions. Enough for the signer and message checks.
 */
export function wireTransaction(slots: readonly SlotSpec[], blockhashByte = 7): string {
  const base58 = getBase58Encoder();
  const message = [
    0x80,
    slots.length,
    0,
    0,
    slots.length,
    ...slots.flatMap((slot) => [...base58.encode(slot.address)]),
    ...new Array<number>(32).fill(blockhashByte),
    0,
    0,
  ];
  const signatures = slots.flatMap((slot) => new Array<number>(64).fill(slot.signed ? 0x11 : 0));
  return getBase64Decoder().decode(Uint8Array.from([slots.length, ...signatures, ...message]));
}

/** The same transaction with `address`'s slot filled, as a wallet's signature would. */
export function signAs(base64: string, address: string, byte = 0x22): string {
  const bytes = Uint8Array.from(getBase64Encoder().encode(base64));
  const count = bytes[0] ?? 0;
  const keysStart = 1 + count * 64 + 5;
  const target = getBase58Encoder().encode(address);
  for (let slot = 0; slot < count; slot += 1) {
    const key = bytes.subarray(keysStart + slot * 32, keysStart + (slot + 1) * 32);
    if (key.every((value, index) => value === target[index])) {
      bytes.fill(byte, 1 + slot * 64, 1 + (slot + 1) * 64);
    }
  }
  return getBase64Decoder().decode(bytes);
}

/** The base58 signature `signAs` writes. */
export function signatureOf(byte = 0x22): string {
  return getBase58Decoder().decode(new Uint8Array(64).fill(byte));
}

/** A clock that only moves when the test says so. */
export class ManualClock implements Clock {
  #now: number;
  #timers: { at: number; resolve: () => void }[] = [];

  constructor(start = Date.UTC(2026, 11, 7, 6, 0, 0)) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  get pendingTimers(): number {
    return this.#timers.length;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const timer = { at: this.#now + ms, resolve };
      this.#timers.push(timer);
      signal?.addEventListener('abort', () => {
        this.#timers = this.#timers.filter((entry) => entry !== timer);
        resolve();
      });
    });
  }

  advance(ms: number): void {
    this.#now += ms;
    const due = this.#timers.filter((timer) => timer.at <= this.#now);
    this.#timers = this.#timers.filter((timer) => timer.at > this.#now);
    for (const timer of due) timer.resolve();
  }
}

/** Lets pending promise callbacks run. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

export interface Answer {
  readonly status: number;
  readonly body?: unknown;
  /** Sent as is instead of `body`, for bodies that aren't JSON. */
  readonly text?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface RecordedCall {
  readonly url: string;
  readonly init: TransportRequest;
}

/** A transport that answers from a queue and records every call. */
export function fakeTransport(answers: (Answer | 'hang' | 'network')[]): {
  transport: Transport;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const transport: Transport = (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (answer === undefined) return Promise.reject(new Error('no answer queued'));
    if (answer === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (answer === 'hang') return hang(init.signal);
    return Promise.resolve(toResponse(answer));
  };
  return { transport, calls };
}

/** Never answers; rejects like fetch once the request is aborted. */
function hang(signal: AbortSignal): Promise<TransportResponse> {
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(new DOMException('aborted', 'AbortError'));
    });
  });
}

function toResponse(answer: Answer): TransportResponse {
  const headers = new Map(
    Object.entries(answer.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const text = answer.text ?? JSON.stringify(answer.body);
  return {
    status: answer.status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    text: () => Promise.resolve(text),
  };
}
