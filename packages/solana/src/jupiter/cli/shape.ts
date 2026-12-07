/// <reference types="node" />
/**
 * Confirms the /order shapes in test/jupiter/fixtures.ts against one live
 * answer. Run it yourself, with the key in the environment:
 *
 *   JUPITER_API_KEY=... pnpm --filter @voxsol/solana jupiter:shape
 *
 * Optional: JUPITER_SHAPE_TAKER, the address of a throwaway wallet holding a
 * little SOL, to get a built transaction. Without it the answer is a quote
 * only. It asks for one order of 0.001 SOL to USDC and never calls /execute,
 * so nothing is signed or sent.
 *
 * It prints field names and types only: never a value, the key, the taker
 * or the transaction. For a few fields it adds a class instead of the value
 * (whether a string is empty, which documented value an enum has, the
 * format of a timestamp, how many signature slots are filled).
 *
 * Node runs this file as it is, so it imports nothing from the package.
 */

const ORDER_URL = 'https://api.jup.ag/swap/v2/order';
const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TIMEOUT_MS = 10_000;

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
  'prioritizationFeePayer',
  'rentFeePayer',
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

async function main(): Promise<void> {
  const apiKey = process.env.JUPITER_API_KEY ?? '';
  if (apiKey === '') {
    process.stdout.write('Set JUPITER_API_KEY in the environment first.\n');
    process.exitCode = 1;
    return;
  }
  const taker = process.env.JUPITER_SHAPE_TAKER ?? '';
  const params = new URLSearchParams({ inputMint: SOL, outputMint: USDC, amount: '1000000' });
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
}

function describeFields(body: Record<string, unknown>): void {
  print('fields (name: type):');
  for (const line of shapeLines(body, '')) print(`  ${line}`);
  const missing = DOCUMENTED.filter((name) => !Object.hasOwn(body, name));
  print(`documented fields absent: ${missing.length === 0 ? 'none' : missing.join(', ')}`);
  for (const [name, values] of Object.entries(ENUMS)) {
    if (Object.hasOwn(body, name))
      print(`${name} is a documented value: ${values.includes(body[name]) ? 'yes' : 'no'}`);
  }
  if (typeof body.expireAt === 'string')
    print(`expireAt format: ${timestampFormat(body.expireAt)}`);
  if (typeof body.transaction === 'string' && body.transaction !== '') {
    print(`transaction signature slots: ${signatureSlots(body.transaction)}`);
  }
}

/** One line per field, nested objects with dotted names, arrays by their first element. */
function shapeLines(value: Record<string, unknown>, prefix: string): string[] {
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
  if (typeof value === 'number') return Number.isInteger(value) ? 'number (integer)' : 'number';
  return typeof value;
}

function timestampFormat(value: string): string {
  if (/^\d{10}$/.test(value)) return 'digits, 10 (Unix seconds?)';
  if (/^\d{13}$/.test(value)) return 'digits, 13 (Unix milliseconds?)';
  if (/^\d+$/.test(value)) return 'digits, another length';
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return 'ISO 8601';
  return 'other';
}

/** How many signature slots the transaction has and which are filled, never their bytes. */
function signatureSlots(base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  const count = bytes[0] ?? 0;
  if (count >= 0x80) return 'unreadable count';
  const filled: string[] = [];
  for (let slot = 0; slot < count; slot += 1) {
    const signature = bytes.subarray(1 + slot * 64, 1 + (slot + 1) * 64);
    filled.push(signature.some((byte) => byte !== 0) ? 'filled' : 'empty');
  }
  return `${String(count)} (${filled.join(', ')})`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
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
