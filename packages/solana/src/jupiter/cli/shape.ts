/// <reference types="node" />
/**
 * Confirms the /order shapes in test/jupiter/fixtures.ts against one live
 * answer. Run it yourself, with the key in the environment:
 *
 *   JUPITER_API_KEY=... pnpm --filter @voxsol/solana jupiter:shape
 *
 * Optional:
 * - JUPITER_SHAPE_TAKER: a throwaway wallet's address, to get a built
 *   transaction. Without it the answer is a quote only.
 * - JUPITER_SHAPE_PAIR: SOL-USDC (default), USDC-SOL, USDC-USDT, USDT-USDC,
 *   SOL-USDT or USDT-SOL.
 * - JUPITER_SHAPE_AMOUNT: the input in base units (default 1000000: 0.001 SOL
 *   or 1 USDC). The gasless path needs a taker holding under 0.01 SOL and a
 *   trade of about USD 10, such as USDC-SOL with 10000000.
 *
 * It asks for one order and never calls /execute, so nothing is signed or
 * sent. It prints field names and types, and yes/no relations between
 * fields, never a value, the key, the taker, the transaction or the keys of
 * a map. Node runs this file as it is, so it imports nothing.
 */

const ORDER_URL = 'https://api.jup.ag/swap/v2/order';
const MINTS: Readonly<Record<string, string>> = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
};
const GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB';
const TIMEOUT_MS = 10_000;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ADDRESS_LIKE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Every field the fixtures declare, so missing ones are named too. */
const DOCUMENTED = [
  'mode',
  'inputMint',
  'outputMint',
  'inAmount',
  'outAmount',
  'otherAmountThreshold',
  'swapMode',
  'slippageBps',
  'routePlan',
  'referralAccount',
  'feeMint',
  'feeBps',
  'platformFee',
  'signatureFeePayer',
  'signatureFeeLamports',
  'prioritizationFeePayer',
  'prioritizationFeeLamports',
  'rentFeePayer',
  'rentFeeLamports',
  'router',
  'transactionVersion',
  'transaction',
  'lastValidBlockHeight',
  'gasless',
  'requestId',
  'taker',
  'maker',
  'expireAt',
  'errorCode',
];

/** Enum fields and their documented values: the script says whether the value is one. */
const ENUMS: Readonly<Record<string, readonly unknown[]>> = {
  mode: ['ultra', 'manual'],
  swapMode: ['ExactIn'],
  router: ['metis', 'jupiterz', 'dflow', 'okx'],
  transactionVersion: [0, 1],
};

const HEADERS = [
  'retry-after',
  'x-ratelimit-remaining',
  'x-ratelimit-current',
  'x-ratelimit-reset',
  'x-api-gateway-request-id',
];

type Body = Record<string, unknown>;

async function main(): Promise<void> {
  const apiKey = process.env.JUPITER_API_KEY ?? '';
  const pair = (process.env.JUPITER_SHAPE_PAIR ?? 'SOL-USDC').split('-');
  const amount = process.env.JUPITER_SHAPE_AMOUNT ?? '1000000';
  const inputMint = MINTS[pair[0] ?? ''];
  const outputMint = MINTS[pair[1] ?? ''];
  if (
    apiKey === '' ||
    inputMint === undefined ||
    outputMint === undefined ||
    !/^[1-9]\d{0,19}$/.test(amount)
  ) {
    print('Set JUPITER_API_KEY, and use a pair such as USDC-SOL and an amount in base units.');
    process.exitCode = 1;
    return;
  }
  const taker = process.env.JUPITER_SHAPE_TAKER ?? '';
  const params = new URLSearchParams({ inputMint, outputMint, amount });
  if (taker !== '') params.set('taker', taker);
  const response = await fetch(`${ORDER_URL}?${params.toString()}`, {
    headers: { 'x-api-key': apiKey },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  print(`HTTP status: ${String(response.status)}`);
  print(`with a taker: ${taker === '' ? 'no (quote only)' : 'yes'}`);
  for (const name of HEADERS)
    print(`header ${name}: ${response.headers.has(name) ? 'present' : 'absent'}`);
  const body: unknown = await response.json().catch(() => undefined);
  if (!isRecord(body)) {
    print(`body: ${body === undefined ? 'not JSON' : typeOf(body)}`);
    return;
  }
  describeFields(body);
  describeFees(body);
  describePayers(body, taker);
}

function describeFields(body: Body): void {
  print('fields (name: type):');
  for (const line of shapeLines(body, '')) print(`  ${line}`);
  const missing = DOCUMENTED.filter((name) => !Object.hasOwn(body, name));
  print(`documented fields absent: ${missing.length === 0 ? 'none' : missing.join(', ')}`);
  for (const [name, values] of Object.entries(ENUMS)) {
    if (Object.hasOwn(body, name))
      print(`${name} is a documented value: ${yes(values.includes(body[name]))}`);
  }
  if (typeof body.expireAt === 'string')
    print(`expireAt format: ${timestampFormat(body.expireAt)}`);
}

/** How the fee fields relate, as yes/no answers. */
function describeFees(body: Body): void {
  const platform = isRecord(body.platformFee) ? body.platformFee : null;
  const total = typeof body.feeBps === 'number' ? body.feeBps : null;
  const rate = typeof platform?.feeBps === 'number' ? platform.feeBps : null;
  if (total !== null && rate !== null) {
    print(
      `total rate (feeBps) against platform rate: ${total > rate ? 'greater' : total === rate ? 'equal' : 'less'}`,
    );
  }
  const feeMint = typeof body.feeMint === 'string' ? body.feeMint : null;
  print(
    `fee mint is: ${feeMint === null ? 'absent' : feeMint === body.inputMint ? 'the input' : feeMint === body.outputMint ? 'the output' : 'neither'}`,
  );
  const feeAmount = digits(platform?.amount);
  if (feeAmount === null || rate === null) return;
  for (const [side, base] of [
    ['input', digits(body.inAmount)],
    ['output', digits(body.outAmount)],
  ] as const) {
    if (base !== null)
      print(
        `platform amount = ${side} amount x platform rate: ${yes(matchesRate(feeAmount, base, rate))}`,
      );
  }
  const routeOut = routeOutput(body);
  const outAmount = digits(body.outAmount);
  if (routeOut !== null && outAmount !== null) {
    print(`outAmount equals the route's output (before the fee): ${yes(outAmount === routeOut)}`);
    print(
      `outAmount equals the route's output minus the platform amount (after): ${yes(outAmount === routeOut - feeAmount)}`,
    );
  }
}

/** Who pays and signs, as relations to the taker, the sponsor and the maker. */
function describePayers(body: Body, taker: string): void {
  for (const name of ['signatureFeePayer', 'prioritizationFeePayer', 'rentFeePayer']) {
    const payer = body[name];
    if (typeof payer !== 'string') continue;
    print(
      `${name}: is the taker ${yes(payer === taker)}, the gas sponsor ${yes(payer === GAS_SPONSOR)}, the maker ${yes(payer === body.maker)}`,
    );
  }
  if (typeof body.transaction !== 'string' || body.transaction === '') return;
  const slots = signerSlots(body.transaction);
  if (slots === null) {
    print('transaction signer slots: unreadable');
    return;
  }
  print(
    `transaction signer slots: ${String(slots.length)}, any already filled: ${yes(slots.some((slot) => slot.filled))}`,
  );
  slots.forEach((slot, index) => {
    const roles = [
      ['taker', taker],
      ['gas sponsor', GAS_SPONSOR],
      ['maker', body.maker],
      ['signatureFeePayer', body.signatureFeePayer],
    ]
      .filter(([, address]) => typeof address === 'string' && address === slot.address)
      .map(([role]) => role);
    print(
      `  slot ${String(index)}: ${slot.filled ? 'filled' : 'empty'}, is: ${roles.length === 0 ? 'nobody named' : roles.join(', ')}`,
    );
  });
}

/** One line per field, nested objects with dotted names, arrays by their first element. */
function shapeLines(value: Body, prefix: string): string[] {
  const keys = Object.keys(value);
  if (keys.length > 0 && keys.every((key) => ADDRESS_LIKE.test(key))) {
    const first: unknown = value[keys[0] ?? ''];
    return [
      `${prefix}<map>: ${String(keys.length)} entries, address-like keys, values ${typeOf(first)}`,
    ];
  }
  const lines: string[] = [];
  for (const [name, field] of Object.entries(value)) {
    const path = `${prefix}${name}`;
    lines.push(`${path}: ${typeOf(field)}`);
    if (isRecord(field)) lines.push(...shapeLines(field, `${path}.`));
    const first: unknown = Array.isArray(field) ? field[0] : undefined;
    if (isRecord(first)) lines.push(...shapeLines(first, `${path}[].`));
  }
  return lines;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value))
    return value.length === 0 ? 'array (empty)' : `array of ${typeOf(value[0])}`;
  if (typeof value === 'string') return value === '' ? 'string (empty)' : 'string';
  if (typeof value === 'number')
    return Number.isInteger(value) ? 'number (integer)' : 'number (fractional)';
  return typeof value;
}

function timestampFormat(value: string): string {
  if (/^\d{10}$/.test(value)) return 'digits, 10 (Unix seconds?)';
  if (/^\d{13}$/.test(value)) return 'digits, 13 (Unix milliseconds?)';
  if (/^\d+$/.test(value)) return 'digits, another length';
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'ISO 8601';
  return 'other';
}

/** True if `amount` is base x rate / 10,000, rounded down or up. The rate may be fractional. */
function matchesRate(amount: bigint, base: bigint, rateBps: number): boolean {
  const micros = BigInt(Math.round(rateBps * 1_000_000));
  const scaled = base * micros;
  const unit = 10_000n * 1_000_000n;
  const floor = scaled / unit;
  return amount === floor || amount === floor + 1n;
}

/** The route's total output in the output mint: the steps that end there, summed. */
function routeOutput(body: Body): bigint | null {
  if (!Array.isArray(body.routePlan)) return null;
  let sum = 0n;
  for (const step of body.routePlan) {
    const info = isRecord(step) && isRecord(step.swapInfo) ? step.swapInfo : null;
    const out = digits(info?.outAmount);
    if (info === null || out === null) return null;
    if (info.outputMint === body.outputMint) sum += out;
  }
  return sum;
}

/** The required signers' addresses in slot order, from the message's own account keys. */
function signerSlots(base64: string): { address: string; filled: boolean }[] | null {
  const bytes = Buffer.from(base64, 'base64');
  const count = bytes[0] ?? 0;
  const message = 1 + count * 64;
  if (count >= 0x80 || bytes[message] !== 0x80) return null;
  const signers = bytes[message + 1] ?? 0;
  const keyCount = bytes[message + 4] ?? 0;
  if (signers !== count || keyCount >= 0x80 || keyCount < signers) return null;
  return Array.from({ length: count }, (_, slot) => ({
    address: base58(bytes.subarray(message + 5 + slot * 32, message + 5 + (slot + 1) * 32)),
    filled: bytes.subarray(1 + slot * 64, 1 + (slot + 1) * 64).some((byte) => byte !== 0),
  }));
}

function base58(bytes: Uint8Array): string {
  let value = BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
  let text = '';
  for (; value > 0n; value /= 58n) text = (BASE58[Number(value % 58n)] ?? '') + text;
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = `1${text}`;
  }
  return text;
}

function digits(value: unknown): bigint | null {
  return typeof value === 'string' && /^\d{1,20}$/.test(value) ? BigInt(value) : null;
}

function yes(value: boolean): string {
  return value ? 'yes' : 'no';
}

function isRecord(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

main().catch((error: unknown) => {
  // Only the class name: a fetch error's message or cause can quote the URL.
  print(`failed: ${error instanceof Error ? error.name : 'non-error thrown'}`);
  process.exitCode = 1;
});
