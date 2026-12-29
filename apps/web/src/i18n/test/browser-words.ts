import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = fileURLToPath(new URL('../../', import.meta.url));
const ENDINGS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

interface Module {
  /** Whether it says 'use client'. */
  readonly client: boolean;
  /** The app's own files it brings in as it loads. Packages and types are left out. */
  readonly imports: readonly string[];
  /** The groups of words it reads. */
  readonly reads: readonly string[];
  /** The `names` given to each <PageWords> in it. */
  readonly gives: readonly string[];
}

function fileOf(specifier: string, from: string): string | undefined {
  const base = specifier.startsWith('@/')
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : undefined;
  if (base === undefined) return undefined;
  return ENDINGS.map((ending) => base + ending).find(
    (path) => /\.tsx?$/.test(path) && existsSync(path) && statSync(path).isFile(),
  );
}

/** What an `import` or `export … from` runs, or null when all of it is types. */
function broughtIn(node: ts.Node): string | null {
  if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
    return (node.moduleSpecifier as ts.StringLiteral).text;
  }
  if (!ts.isImportDeclaration(node)) return null;
  const { importClause: clause } = node;
  const named = clause?.namedBindings;
  const typesOnly =
    clause?.phaseModifier === ts.SyntaxKind.TypeKeyword ||
    (clause?.name === undefined &&
      named !== undefined &&
      ts.isNamedImports(named) &&
      named.elements.length > 0 &&
      named.elements.every((element) => element.isTypeOnly));
  return typesOnly ? null : (node.moduleSpecifier as ts.StringLiteral).text;
}

/** The group a `useTranslations('Auth')` reads. A name worked out as the page runs cannot be followed. */
function groupRead(node: ts.Node, source: ts.SourceFile): string | null {
  if (!ts.isCallExpression(node) || node.expression.getText(source) !== 'useTranslations') {
    return null;
  }
  const [name] = node.arguments;
  if (name === undefined || !ts.isStringLiteral(name)) {
    throw new Error(`${source.fileName} calls useTranslations without a plain name.`);
  }
  return name.text;
}

function namesGiven(node: ts.Node, source: ts.SourceFile): readonly string[] {
  if (!ts.isJsxOpeningElement(node) || node.tagName.getText(source) !== 'PageWords') return [];
  return [...node.attributes.getText(source).matchAll(/'([\w.]+)'/g)].map(([, name = '']) => name);
}

function readModule(file: string): Module {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports: string[] = [];
  const reads: string[] = [];
  const gives: string[] = [];
  const visit = (node: ts.Node) => {
    const path = fileOf(broughtIn(node) ?? '', file);
    if (path !== undefined) imports.push(path);
    const group = groupRead(node, source);
    if (group !== null) reads.push(group);
    gives.push(...namesGiven(node, source));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { client: /^['"]use client['"]/.test(text), imports, reads, gives };
}

const modules = new Map<string, Module>();
function moduleAt(file: string): Module {
  const known = modules.get(file) ?? readModule(file);
  modules.set(file, known);
  return known;
}

/** Every group of words that code of `entry` reads in the browser, and what the page gives it. */
export function browserWords(entry: string): {
  readonly reads: string[];
  readonly gives: string[];
} {
  const seen = new Set<string>();
  const reads = new Set<string>();
  const walk = (file: string, inBrowser: boolean) => {
    const { client, imports, reads: groups } = moduleAt(file);
    const here = inBrowser || client;
    const visit = `${file} ${String(here)}`;
    if (seen.has(visit)) return;
    seen.add(visit);
    if (here) for (const group of groups) reads.add(group);
    for (const path of imports) walk(path, here);
  };
  const start = join(SRC, entry);
  walk(start, false);
  return { reads: [...reads].sort(), gives: [...moduleAt(start).gives].sort() };
}
