import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = join(packageRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const toWords = join(packageRoot, 'node_modules', 'to-words');

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const MUMMY = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

const SCREEN =
  'You send 1.5 USDC (about ₹133) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03).';
const HINDI =
  'आप Mummy (7xKX…gAsU) को 1.5 USDC (लगभग ₹133) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।';
const SPEECH =
  'You send one point five U S D C, about one hundred thirty three rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise.';

const ALLOWED = new Set(['package.json', 'README.md', 'LICENSE', 'index.js']);

const RUNNER = `import { createDescriber, describeBalanceDiff } from 'spoken-preview';

const USDC = ${JSON.stringify(USDC)};
const BONK = ${JSON.stringify(BONK)};
const MUMMY = ${JSON.stringify(MUMMY)};

const simulation = {
  movements: [
    {
      mint: USDC,
      baseUnits: 1500000n,
      direction: 'out',
      value: { amount: 133, currency: 'INR' },
      counterparty: { kind: 'contact', name: 'Mummy', address: MUMMY },
    },
  ],
  networkFee: { lamports: 5000n, value: { amount: 0.03, currency: 'INR' } },
};

function same(name, actual, wanted) {
  if (actual !== wanted) throw new Error(name + '\\n' + actual);
}

same('screen', describeBalanceDiff(simulation, 'en', 'text'), ${JSON.stringify(SCREEN)});
same('hindi', describeBalanceDiff(simulation, 'hi', 'text'), ${JSON.stringify(HINDI)});
same('speech', describeBalanceDiff(simulation, 'en', 'speech'), ${JSON.stringify(SPEECH)});

const custom = createDescriber([
  { mint: BONK, symbol: 'BONK', decimals: 5, spoken: { en: 'Bonk', hi: 'बोंक' } },
]);
same(
  'bonk',
  custom.formatTokenAmount({ mint: BONK, baseUnits: 100000n }),
  '1 BONK',
);

const unknown = {
  movements: [
    {
      mint: BONK,
      baseUnits: 100000n,
      direction: 'out',
      value: null,
      counterparty: { kind: 'contact', name: 'Mummy', address: MUMMY },
    },
  ],
  networkFee: { lamports: 0n, value: null },
};
if (!(throws(describeBalanceDiff, unknown) instanceof RangeError)) {
  throw new Error('An unknown mint was accepted.');
}

const lied = {
  movements: [
    {
      mint: USDC,
      baseUnits: 1000000n,
      decimals: 0,
      direction: 'out',
      value: null,
      counterparty: { kind: 'contact', name: 'Mummy', address: MUMMY },
    },
  ],
  networkFee: { lamports: 0n, value: null },
};
if (!(throws(describeBalanceDiff, lied) instanceof TypeError)) {
  throw new Error('A caller decimal was accepted.');
}

for (const specifier of ['@voxsol/intents', '@voxsol/spoken-preview']) {
  if (!(await missing(specifier))) throw new Error(specifier + ' resolved.');
}

function throws(describe, diff) {
  try {
    describe(diff, 'en', 'text');
  } catch (error) {
    return error;
  }
  return null;
}

async function missing(specifier) {
  try {
    await import(specifier);
  } catch (error) {
    return error !== null && typeof error === 'object' && error.code === 'ERR_MODULE_NOT_FOUND';
  }
  return false;
}
`;

const CHECKER = `import {
  createDescriber,
  describeBalanceDiff,
  type BalanceDiff,
  type Describer,
} from 'spoken-preview';

const simulation: BalanceDiff = {
  movements: [
    {
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      baseUnits: 1_500_000n,
      direction: 'out',
      value: { amount: 133, currency: 'INR' },
      counterparty: {
        kind: 'contact',
        name: 'Mummy',
        address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      },
    },
  ],
  networkFee: { lamports: 5_000n, value: { amount: 0.03, currency: 'INR' } },
};

const screen: string = describeBalanceDiff(simulation, 'en', 'text');
const hindi: string = describeBalanceDiff(simulation, 'hi', 'text');
const speech: string = describeBalanceDiff(simulation, 'en', 'speech');

const custom: Describer = createDescriber([
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    decimals: 5,
    spoken: { en: 'Bonk', hi: 'बोंक' },
  },
]);

const bonk: string = custom.formatTokenAmount({
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  baseUnits: 100_000n,
});

export const checked = [screen, hindi, speech, bonk];
`;

const TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "verbatimModuleSyntax": true,
    "noEmit": true,
    "skipLibCheck": false,
    "types": [],
    "rootDir": "."
  },
  "files": ["check.ts"]
}
`;

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited ${String(result.status)}.`);
}

function build() {
  run(process.execPath, [join(packageRoot, 'scripts', 'build-package.mjs')], { cwd: packageRoot });
}

function readPack(stdout, destination) {
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('npm pack did not return JSON.');
  const parsed = JSON.parse(stdout.slice(start, end + 1));
  const entry = parsed[0];
  if (entry === undefined || typeof entry.filename !== 'string') {
    throw new Error('npm pack returned no tarball name.');
  }
  const path = join(destination, entry.filename);
  return { filename: entry.filename, bytes: statSync(path).size, path };
}

function npmCli() {
  // Node ships this file beside its binary. Running it with node is the same
  // program as the npm command, without depending on a shim on PATH.
  return join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

function pack(destination) {
  const home = join(destination, '..', 'home');
  const cache = join(home, '.npm');
  mkdirSync(cache, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [
      npmCli(),
      'pack',
      '--json',
      '--offline',
      '--ignore-scripts',
      '--cache',
      cache,
      '--pack-destination',
      destination,
    ],
    {
      cwd: join(packageRoot, 'dist'),
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: home, TMPDIR: process.env.TMPDIR ?? tmpdir() },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm pack exited ${String(result.status)}.\n${result.stderr ?? ''}`);
  }
  return readPack(result.stdout ?? '', destination);
}

function unpack(tarball, root) {
  const modules = join(root, 'node_modules');
  mkdirSync(modules, { recursive: true });
  run('tar', ['-xzf', tarball, '-C', modules]);
  renameSync(join(modules, 'package'), join(modules, 'spoken-preview'));
  symlinkSync(realpathSync(toWords), join(modules, 'to-words'));
}

function childEnv() {
  return {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    LANG: process.env.LANG ?? 'C.UTF-8',
  };
}

function writeConsumer(root) {
  writeFileSync(join(root, 'package.json'), '{"private":true,"type":"module"}\n');
  writeFileSync(join(root, 'run.mjs'), RUNNER);
  writeFileSync(join(root, 'check.ts'), CHECKER);
  writeFileSync(join(root, 'tsconfig.json'), TSCONFIG);
}

function runPacked(root) {
  run(process.execPath, [join(root, 'run.mjs')], { cwd: root, env: childEnv() });
}

function typecheck(root) {
  run(process.execPath, [tscBin, '-p', join(root, 'tsconfig.json')], {
    cwd: root,
    env: childEnv(),
  });
}

function assertIdentity(manifest) {
  const label = `${String(manifest.name)}@${String(manifest.version)}`;
  if (manifest.name !== 'spoken-preview' || !/^\d+\.\d+\.\d+$/.test(String(manifest.version))) {
    throw new Error(`Expected spoken-preview at a plain version, got ${label}.`);
  }
  if (manifest.private === true) throw new Error('The published package is marked private.');
}

function assertMetadata(manifest) {
  const keys = ['files', 'exports', 'types', 'engines', 'repository', 'keywords', 'license'];
  const missing = keys.filter((key) => manifest[key] === undefined);
  if (missing.length > 0) throw new Error(`Published package.json lacks ${missing.join(', ')}.`);
  if (manifest.sideEffects !== false) throw new Error('sideEffects must be false.');
  if (manifest.engines.node !== '>=22.13.0') throw new Error('engines.node is wrong.');
  for (const word of ['solana', 'transaction', 'preview', 'speech', 'hindi', 'english']) {
    if (!manifest.keywords.includes(word)) throw new Error(`Missing keyword ${word}.`);
  }
}

function assertDependency(manifest) {
  const text = JSON.stringify(manifest);
  if (text.includes('workspace:') || text.includes('catalog:') || text.includes('@voxsol/')) {
    throw new Error('Published package.json still names the workspace.');
  }
  const deps = manifest.dependencies;
  if (!deps || deps['to-words'] !== '7.5.1' || Object.keys(deps).length !== 1) {
    throw new Error('to-words 7.5.1 must be the only dependency.');
  }
}

function assertManifest(unpacked) {
  const manifest = JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8'));
  assertIdentity(manifest);
  assertMetadata(manifest);
  assertDependency(manifest);
}

function listFiles(dir, prefix, out) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    if (statSync(path).isDirectory()) listFiles(path, rel, out);
    else out.push({ rel, path });
  }
  return out;
}

function allowedFile(rel) {
  return ALLOWED.has(rel) || rel.endsWith('.d.ts');
}

function assertClean(rel, text) {
  if (rel.endsWith('.d.ts') && text.includes('@voxsol'))
    throw new Error(`${rel} mentions @voxsol.`);
  const banned =
    /from ['"]@voxsol|import\(['"]@voxsol|require\(['"]@voxsol|workspace:|catalog:|sourceMappingURL|\/Users\/|\/home\//;
  if (banned.test(text)) throw new Error(`${rel} is not safe to publish.`);
}

function assertStandalone(unpacked) {
  const found = listFiles(unpacked, '', []);
  const unexpected = found.filter((file) => !allowedFile(file.rel));
  if (unexpected.length > 0) {
    throw new Error(`Unexpected tarball files: ${unexpected.map((file) => file.rel).join(', ')}.`);
  }
  for (const file of found) assertClean(file.rel, readFileSync(file.path, 'utf8'));
  return found.map((file) => file.rel).sort();
}

function report(packed, names) {
  const lines = [`tarball ${packed.filename}`, `bytes ${String(packed.bytes)}`, 'files:'];
  for (const name of names) lines.push(`  ${name}`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

function main() {
  build();
  const root = join(tmpdir(), `spoken-preview-pack-${String(process.pid)}`);
  rmSync(root, { recursive: true, force: true });
  const destination = join(root, 'pack');
  mkdirSync(destination, { recursive: true });
  try {
    const packed = pack(destination);
    const unpacked = join(root, 'node_modules', 'spoken-preview');
    unpack(packed.path, root);
    writeConsumer(root);
    runPacked(root);
    typecheck(root);
    assertManifest(unpacked);
    report(packed, assertStandalone(unpacked));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main();
