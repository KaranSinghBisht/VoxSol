import 'server-only';
import * as z from 'zod';
import { scrubText } from '../scrub';

/** One violation in report-uri's format, which Sentry's security endpoint documents. */
export interface LegacyReport {
  readonly 'csp-report': Readonly<Record<string, string | number>>;
}

type Kind = 'url' | 'text' | 'number';

/**
 * The fields passed on: the legacy name, the Reporting API's name, and how
 * each is cleaned. Everything else is dropped, notably original-policy (it
 * holds the page's nonce) and the Reporting API's user_agent.
 */
const FIELDS: readonly (readonly [string, string, Kind])[] = [
  ['document-uri', 'documentURL', 'url'],
  ['referrer', 'referrer', 'url'],
  ['blocked-uri', 'blockedURL', 'url'],
  ['source-file', 'sourceFile', 'url'],
  ['effective-directive', 'effectiveDirective', 'text'],
  ['violated-directive', 'effectiveDirective', 'text'],
  ['disposition', 'disposition', 'text'],
  ['script-sample', 'sample', 'text'],
  ['line-number', 'lineNumber', 'number'],
  ['column-number', 'columnNumber', 'number'],
  ['status-code', 'statusCode', 'number'],
];

/** A URL without its query and fragment (also scrubbed, like any text); a keyword such as "inline" as it is. */
function cleanUrl(value: string): string {
  const cut = value.search(/[?#]/);
  return scrubText(cut === -1 ? value : value.slice(0, cut));
}

function clean(value: unknown, kind: Kind): string | number | undefined {
  if (kind === 'number') {
    const number = typeof value === 'string' ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
  }
  if (typeof value !== 'string') return undefined;
  return kind === 'url' ? cleanUrl(value) : scrubText(value);
}

/**
 * A violation's fields, read by their legacy names (0) or the Reporting
 * API's (1), as a legacy report. The Reporting API has no
 * violated-directive, so its effectiveDirective fills both.
 */
function toLegacy(source: Readonly<Record<string, unknown>>, names: 0 | 1): LegacyReport {
  const fields: Record<string, string | number> = {};
  for (const field of FIELDS) {
    const value = clean(source[field[names]], field[2]);
    if (value !== undefined) fields[field[0]] = value;
  }
  return { 'csp-report': fields };
}

const Legacy = z.object({ 'csp-report': z.record(z.string(), z.unknown()) });
const Batch = z
  .array(z.looseObject({ type: z.string(), body: z.record(z.string(), z.unknown()) }))
  .max(50);

/** The legacy content type, which report-uri sends. */
export const LEGACY_TYPE = 'application/csp-report';
/** The Reporting API's content type, which report-to sends (and Chrome alone, when both are set). */
export const REPORTING_TYPE = 'application/reports+json';

/**
 * The violations in a request body, each as a cleaned legacy report, or
 * null when the body is neither format. A Reporting API batch keeps only
 * its CSP violations.
 */
export function readViolations(contentType: string, json: unknown): LegacyReport[] | null {
  if (contentType === LEGACY_TYPE) {
    const report = Legacy.safeParse(json);
    return report.success ? [toLegacy(report.data['csp-report'], 0)] : null;
  }
  const batch = Batch.safeParse(json);
  if (!batch.success) return null;
  const violations = batch.data.filter((report) => report.type === 'csp-violation');
  return violations.length === 0 ? null : violations.map((report) => toLegacy(report.body, 1));
}
