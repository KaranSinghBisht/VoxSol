import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import { UpstreamError, type Fetch } from '@/features/portfolio/server/upstream';
import {
  checkTokenFacts,
  factCheckLogFields,
  type FactCheckReport,
  type MintReader,
} from '@/features/token-policy/check-facts';
import { heliusMintReader } from './helius-mint-reader';
import type { Job, JobOutcome } from './job-handler';

export interface TokenFactsDeps {
  readonly fetch?: Fetch;
  /** Builds the mint reader from HELIUS_API_KEY; heliusMintReader by default. */
  readonly reader?: (apiKey: string) => MintReader;
}

/**
 * Reads the three beta token mints from the chain (three getAccountInfo
 * calls, one at a time) and compares them with the facts recorded in
 * features/token-policy/facts.ts, whose warnings users hear. Reads only.
 */
export function tokenFactsJob(deps: TokenFactsDeps = {}): Job {
  return {
    name: 'token_facts',
    routePath: '/api/jobs/token-facts/route',
    run: async (env: EnvSource) => {
      const keys = readPortfolioKeys(env);
      if (!keys.ok) return { kind: 'not_configured', reason: `helius_key_${keys.helius}` };
      const reader = (deps.reader ?? defaultReader(deps.fetch))(keys.keys.helius);
      const failures: string[] = [];
      const report = await checkTokenFacts(recordingFailures(reader, failures));
      return tokenFactsOutcome(report, failures);
    },
  };
}

function defaultReader(fetchImpl: Fetch | undefined): (apiKey: string) => MintReader {
  return (apiKey) => heliusMintReader({ apiKey, fetch: fetchImpl });
}

/**
 * The reader, noting why each read failed (an UpstreamError's fixed kind,
 * such as "timeout" or "rpc"), since checkTokenFacts keeps only "unreadable".
 */
function recordingFailures(read: MintReader, failures: string[]): MintReader {
  return async (mint) => {
    try {
      return await read(mint);
    } catch (error) {
      failures.push(error instanceof UpstreamError ? error.failure : 'other');
      throw error;
    }
  };
}

/**
 * Done while every mint matches its record; an alert when a recorded
 * authority, program or other fact differs, or a mint can't be read, which
 * leaves the warnings users hear unchecked.
 */
export function tokenFactsOutcome(
  report: FactCheckReport,
  failures: readonly string[] = [],
): JobOutcome {
  // Token symbols and field names, as check-facts.ts writes them for its log line.
  const fields = factCheckLogFields(report);
  const changed = String(fields.changed ?? '');
  const unreadable = String(fields.unreadable ?? '');
  const summary = { unchanged: report.unchanged.join(','), changed, unreadable };
  const log = { ...summary, readFailures: failures.join(',') };
  if (!report.alert) return { kind: 'done', summary, log };
  const reasons = [
    ...(report.changed.length > 0 ? ['changed', changed] : []),
    ...(report.unreadable.length > 0 ? ['unreadable', unreadable] : []),
  ];
  return { kind: 'alert', reasons, status: 500, summary, log };
}
