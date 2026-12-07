import 'server-only';
import { isIP } from 'node:net';

/** Longer than any real client ID URL; past this it is refused unread. */
export const MAX_CLIENT_ID_LENGTH = 256;

/**
 * Who may connect at all, by the host of their client ID URL. The beta
 * accepts Claude's own two documents only (README, "Recommendation"):
 * `https://claude.ai/oauth/mcp-oauth-client-metadata` (Claude on the web,
 * desktop and mobile) and `https://claude.ai/oauth/claude-code-client-metadata`
 * (Claude Code). `any` is for after the beta, and for the tests that show
 * what an open server must survive.
 */
export type ClientHostPolicy = ReadonlySet<string> | 'any';
export const BETA_CLIENT_HOSTS: ClientHostPolicy = new Set(['claude.ai']);

export type ClientIdProblem =
  | 'not_a_url'
  | 'not_https'
  | 'credentials'
  | 'fragment'
  | 'no_path'
  | 'dot_segment'
  | 'not_canonical'
  | 'port'
  | 'ip_literal'
  | 'local_name'
  | 'own_issuer'
  | 'host_not_allowed';

/** Names that never point at the public internet (RFC 6761, RFC 8375, common internal suffixes). */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.test'];

function isLocalName(hostname: string): boolean {
  if (hostname === 'localhost' || !hostname.includes('.')) return true;
  return LOCAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/** The URL's own problems, before any policy: the draft's section 3 rules, and ours. */
function shapeProblem(value: string, url: URL): ClientIdProblem | null {
  if (url.protocol !== 'https:') return 'not_https';
  if (url.username !== '' || url.password !== '') return 'credentials';
  if (value.includes('#')) return 'fragment';
  if (url.pathname === '/' || url.pathname === '') return 'no_path';
  if (/(^|\/)\.\.?(\/|$)/.test(value.slice(url.origin.length))) return 'dot_segment';
  // The draft forbids normalizing before comparison, so only the parser's own spelling is accepted.
  if (url.href !== value) return 'not_canonical';
  if (url.port !== '') return 'port';
  const bare = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(bare) !== 0) return 'ip_literal';
  if (isLocalName(url.hostname)) return 'local_name';
  return null;
}

/**
 * Checks a Client ID Metadata Document URL before anything is fetched
 * (draft-ietf-oauth-client-id-metadata-document-03, section 3, read 7 Dec
 * 2026): https, no user name or password, no fragment, a path other than
 * `/`, no dot segments, written in its one canonical form (the draft says
 * the server MUST NOT normalize, so we refuse anything that would need it),
 * the default port only, a DNS name rather than an IP address or a local
 * name, not our own issuer (section 10.1), and a host the policy allows.
 */
export function clientIdProblem(
  value: string,
  issuer: string,
  policy: ClientHostPolicy,
): ClientIdProblem | null {
  if (value.length > MAX_CLIENT_ID_LENGTH || !URL.canParse(value)) return 'not_a_url';
  const url = new URL(value);
  const shape = shapeProblem(value, url);
  if (shape !== null) return shape;
  if (url.origin === new URL(issuer).origin) return 'own_issuer';
  if (policy !== 'any' && !policy.has(url.hostname)) return 'host_not_allowed';
  return null;
}
