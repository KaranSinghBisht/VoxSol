import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DELETE as answeredDelete,
  GET as answeredGet,
  OPTIONS as answeredOptions,
  PATCH as answeredPatch,
  POST as answeredPost,
  PUT as answeredPut,
} from '@/app/api/allowance/answered/route';
import {
  DELETE as claimDelete,
  GET as claimGet,
  OPTIONS as claimOptions,
  PATCH as claimPatch,
  POST as claimPost,
  PUT as claimPut,
} from '@/app/api/allowance/claim/route';
import {
  DELETE as routeDelete,
  GET as routeGet,
  OPTIONS as routeOptions,
  PATCH as routePatch,
  POST as routePost,
  PUT as routePut,
} from '@/app/api/allowance/route/route';
import {
  DELETE as screenDelete,
  GET as screenGet,
  OPTIONS as screenOptions,
  PATCH as screenPatch,
  POST as screenPost,
  PUT as screenPut,
} from '@/app/api/allowance/screen/route';
import { ALLOWANCE_ENABLED } from '../enabled';

const SRC = fileURLToPath(new URL('../../..', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.name === 'node_modules' || entry.name === '.next') return [];
    return entry.isDirectory() ? files(path) : [path];
  });
}

function leaves(value: unknown, prefix: string): string[] {
  if (typeof value === 'string') return [prefix];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    leaves(item, prefix === '' ? key : `${prefix}.${key}`),
  );
}

function specifiers(source: string): string[] {
  const out: string[] = [];
  for (const line of source.split('\n')) {
    if (line.includes('import(')) continue;
    const from = /from\s+['"]([^'"]+)['"]/.exec(line);
    const bare = /import\s+['"]([^'"]+)['"]/.exec(line);
    const spec = from?.[1] ?? bare?.[1];
    if (spec !== undefined) out.push(spec);
  }
  return out;
}

function resolveSpec(fromFile: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  if (base === null) return null;
  const options = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ];
  return options.find((item) => existsSync(item) && statSync(item).isFile()) ?? null;
}

function staticGate(start: string): string | null {
  const seen = new Set<string>();
  const queue = [start];
  const gateDir = `${sep}features${sep}allowance${sep}gate${sep}`;
  const permit = `${sep}gate${sep}permit.ts`;
  const device = `${sep}sign-device.ts`;
  const signing = `${sep}features${sep}signing${sep}`;
  const actions = `${sep}offer-actions.ts`;
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    if (file.endsWith(device)) return file;
    if (file.includes(gateDir) || file.endsWith(actions)) return file;
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      const next = resolveSpec(file, spec);
      if (next === null) continue;
      // The passkey signer names the permit type. A device signer still fails.
      if (file.includes(signing) && next.endsWith(permit)) continue;
      queue.push(next);
    }
  }
  return null;
}

describe('the spend flag', () => {
  it('stays off, and Send and Swap do not load the offer while it is off', () => {
    expect(ALLOWANCE_ENABLED).toBe(false);
    const slot = readFileSync(join(SRC, 'features/allowance/spend/offer-slot.tsx'), 'utf8');
    const flag = slot.indexOf('if (!allowanceShown()) return null');
    const loaded = slot.indexOf("import('./offer-live')");
    expect(flag).toBeGreaterThan(-1);
    expect(loaded).toBeGreaterThan(flag);
    expect(slot).not.toMatch(/from ['"]\.\/offer-live['"]/);
    for (const name of ['features/send/send-section.tsx', 'features/swap/swap-section.tsx']) {
      const text = readFileSync(join(SRC, name), 'utf8');
      expect(text, name).toContain('spend/offer-slot');
      expect(text, name).not.toContain('offer-live');
      expect(text, name).not.toContain('sign-device');
    }
    for (const name of ['features/send/send-section.tsx', 'features/swap/swap-section.tsx']) {
      expect(staticGate(join(SRC, name)), name).toBeNull();
    }
    for (const path of files(join(SRC, 'features/agent-requests'))) {
      if (!path.endsWith('.ts') && !path.endsWith('.tsx')) continue;
      const text = readFileSync(path, 'utf8');
      expect(text, path).not.toContain('offer-live');
      expect(text, path).not.toContain('sign-device');
    }
  });

  it('uses the same spend and limit keys in English and Hindi', () => {
    const en = JSON.parse(readFileSync(join(SRC, '../messages/en.json'), 'utf8')) as {
      Allowance: {
        spend: Record<string, string>;
        limit: Record<string, string>;
        exit: { unfinishedPay: string; unfinishedTrade: string };
      };
    };
    const hi = JSON.parse(readFileSync(join(SRC, '../messages/hi.json'), 'utf8')) as {
      Allowance: { spend: unknown; limit: unknown };
    };
    expect(leaves(en.Allowance.spend, '')).toEqual(leaves(hi.Allowance.spend, ''));
    expect(leaves(en.Allowance.limit, '')).toEqual(leaves(hi.Allowance.limit, ''));
    const blob = JSON.stringify(en.Allowance.spend) + JSON.stringify(en.Allowance.limit);
    const both = blob + JSON.stringify(hi.Allowance.spend) + JSON.stringify(hi.Allowance.limit);
    expect(both).not.toMatch(/\b(?:safe|done)\b|\u2014/);
    expect(en.Allowance.spend.offer).toBe('Use the AI allowance instead');
    expect(en.Allowance.spend.from).toBe('From the AI allowance');
    expect(en.Allowance.spend.confirmed).toBe('Solana has confirmed it.');
    expect(en.Allowance.exit.unfinishedPay).toContain('We cannot tell yet');
    expect(en.Allowance.exit.unfinishedTrade).toContain('We cannot tell yet');
    expect(en.Allowance.exit.unfinishedPay).not.toMatch(/\bsafe\b/);
    expect(en.Allowance.exit.unfinishedTrade).not.toMatch(/\bsafe\b/);
  });

  it('answers 404 for every method while the switch is off', async () => {
    const routes = [
      [answeredGet, answeredPost, answeredPut, answeredPatch, answeredDelete, answeredOptions],
      [claimGet, claimPost, claimPut, claimPatch, claimDelete, claimOptions],
      [routeGet, routePost, routePut, routePatch, routeDelete, routeOptions],
      [screenGet, screenPost, screenPut, screenPatch, screenDelete, screenOptions],
    ];
    for (const handlers of routes) {
      for (const handle of handlers) {
        const response = await handle(new Request('http://localhost/api/allowance'));
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: 'not_found' });
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
    }
  });
});
