import { spawnSync } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(packageRoot, '..', '..');
const dist = join(packageRoot, 'dist');

function run(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: packageRoot,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${script} exited ${String(result.status)}.`);
}

function assertToWordsPin() {
  const published = JSON.parse(readFileSync(join(packageRoot, 'npm', 'package.json'), 'utf8'));
  const installedPath = join(packageRoot, 'node_modules', 'to-words', 'package.json');
  const installed = JSON.parse(readFileSync(installedPath, 'utf8'));
  const pinned = published.dependencies['to-words'];
  if (pinned !== installed.version) {
    throw new Error(
      `npm/package.json pins to-words ${String(pinned)}, but ${installed.version} is installed.`,
    );
  }
}

function rewriteDeclarations() {
  // The app's bundler will not map a ".js" specifier onto this TypeScript
  // source, so the source stays extensionless. Published declarations still
  // need the extension Node requires.
  for (const name of readdirSync(dist)) {
    if (!name.endsWith('.d.ts')) continue;
    const path = join(dist, name);
    const text = readFileSync(path, 'utf8');
    const next = text.replaceAll(
      /(from\s+['"])(\.\.?\/[^'"]+?)(['"])/g,
      (full, open, spec, close) => (spec.endsWith('.js') ? full : `${open}${spec}.js${close}`),
    );
    if (next !== text) writeFileSync(path, next);
  }
}

function assemble() {
  assertToWordsPin();
  copyFileSync(join(packageRoot, 'npm', 'README.md'), join(dist, 'README.md'));
  copyFileSync(join(packageRoot, 'npm', 'package.json'), join(dist, 'package.json'));
  copyFileSync(join(repoRoot, 'LICENSE'), join(dist, 'LICENSE'));
}

run(join(packageRoot, 'node_modules', 'vite', 'bin', 'vite.js'), [
  'build',
  '--config',
  'vite.config.mjs',
]);
run(join(packageRoot, 'node_modules', 'typescript', 'bin', 'tsc'), ['-p', 'tsconfig.build.json']);
rewriteDeclarations();
assemble();
