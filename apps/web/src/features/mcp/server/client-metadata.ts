import 'server-only';
import { z } from 'zod';
import { readCapped } from './capped-read';
import { clientIdProblem, type ClientHostPolicy, type ClientIdProblem } from './client-id';
import { isPublicAddress } from './public-address';
import { isAcceptableRedirectUri } from './redirect-uri';

/** The draft's recommended most to read (section 6): 5 kilobytes. Claude's documents are under 400 bytes. */
export const MAX_DOCUMENT_BYTES = 5120;
/** How long resolving and fetching a document may take, together. Claude allows 10 s per OAuth call. */
export const FETCH_DEADLINE_MS = 3000;
/** How much of the claimed name is kept. The consent screen leads with the host, not this. */
const MAX_NAME_LENGTH = 64;

/** A client as its metadata document describes it, checked. */
export interface ClientMetadata {
  readonly clientId: string;
  /** The document's `client_name`: asserted by the client, so only ever shown beside its host. */
  readonly claimedName: string;
  readonly redirectUris: readonly string[];
}

/**
 * One fetch of a checked URL from a checked address. The transport must
 * connect to `address` (never resolve the name again, so a DNS answer that
 * changes between our check and the connection can't move it), verify TLS
 * for the URL's host name, send no cookies or credentials, and never follow
 * a redirect. See the README for the live one.
 */
export type MetadataTransport = (request: {
  readonly url: URL;
  readonly address: string;
  readonly signal: AbortSignal;
}) => Promise<Response>;

/** A host name's addresses: the live one is `dns.promises.lookup(name, { all: true })`. */
export type ResolveHost = (hostname: string, signal: AbortSignal) => Promise<readonly string[]>;

export interface ClientMetadataDeps {
  readonly transport: MetadataTransport;
  readonly resolve: ResolveHost;
  readonly policy: ClientHostPolicy;
  /** When resolving and fetching give up; FETCH_DEADLINE_MS from the call by default. */
  readonly deadline?: () => AbortSignal;
}

export type MetadataProblem =
  | ClientIdProblem
  | 'unresolvable'
  | 'private_address'
  | 'unreachable'
  | 'redirected'
  | 'status'
  | 'content_type'
  | 'too_large'
  | 'timed_out'
  | 'malformed'
  | 'client_id_mismatch'
  | 'auth_method'
  | 'grant_types'
  | 'redirect_uris';

export type MetadataResult =
  | { readonly ok: true; readonly metadata: ClientMetadata }
  | { readonly ok: false; readonly problem: MetadataProblem };

const ClientDocument = z.object({
  client_id: z.string(),
  client_name: z.string().min(1).max(200),
  redirect_uris: z.array(z.string()).min(1).max(10),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

const JSON_TYPE = /^application\/(?:[a-z0-9.+-]+\+)?json\s*(?:;|$)/i;
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

function fail(problem: MetadataProblem): { readonly ok: false; readonly problem: MetadataProblem } {
  return { ok: false, problem };
}

/** One step's value, or the problem that ends the fetch. */
type Step<T> = { readonly ok: true; readonly value: T } | ReturnType<typeof fail>;

/** Every address the name has must be public: one private answer refuses them all. */
async function publicAddress(
  hostname: string,
  deps: ClientMetadataDeps,
  signal: AbortSignal,
): Promise<Step<string>> {
  let addresses: readonly string[];
  try {
    addresses = await deps.resolve(hostname, signal);
  } catch {
    // No answer, or no time left: either way there is nothing safe to connect to.
    return fail(signal.aborted ? 'timed_out' : 'unresolvable');
  }
  const [first] = addresses;
  if (first === undefined) return fail('unresolvable');
  return addresses.every(isPublicAddress) ? { ok: true, value: first } : fail('private_address');
}

/** The document's bytes, or why there are none. */
async function documentBytes(
  url: URL,
  address: string,
  deps: ClientMetadataDeps,
  signal: AbortSignal,
): Promise<Step<Uint8Array>> {
  let response: Response;
  try {
    response = await deps.transport({ url, address, signal });
  } catch {
    // A refused connection, a TLS failure or the deadline: the client can't be checked.
    return fail(signal.aborted ? 'timed_out' : 'unreachable');
  }
  const problem = responseProblem(response);
  if (problem !== null) {
    await response.body?.cancel().catch(() => undefined);
    return fail(problem);
  }
  const body = await readCapped(response, MAX_DOCUMENT_BYTES, signal);
  if (body instanceof Uint8Array) return { ok: true, value: body };
  return fail(body === 'failed' ? 'unreachable' : body);
}

function responseProblem(response: Response): MetadataProblem | null {
  if (response.redirected || (response.status >= 300 && response.status < 400)) return 'redirected';
  if (response.status !== 200) return 'status';
  return JSON_TYPE.test(response.headers.get('content-type') ?? '') ? null : 'content_type';
}

/** Control and formatting characters (bidirectional overrides among them) removed, then cut. */
function displayName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

/** The document's own rules (MCP client registration, and the draft's sections 4 and 5). */
function checkedDocument(bytes: Uint8Array, clientId: string): MetadataResult {
  let json: unknown;
  try {
    json = JSON.parse(strictUtf8.decode(bytes));
  } catch {
    // Not UTF-8 or not JSON: a malformed document, whatever the details.
    return fail('malformed');
  }
  const parsed = ClientDocument.safeParse(json);
  if (!parsed.success) return fail('malformed');
  const doc = parsed.data;
  if (doc.client_id !== clientId) return fail('client_id_mismatch');
  if ((doc.token_endpoint_auth_method ?? 'none') !== 'none') return fail('auth_method');
  if (doc.grant_types !== undefined && !doc.grant_types.includes('authorization_code'))
    return fail('grant_types');
  if (doc.response_types !== undefined && !doc.response_types.includes('code'))
    return fail('grant_types');
  if (!doc.redirect_uris.every(isAcceptableRedirectUri)) return fail('redirect_uris');
  const claimedName = displayName(doc.client_name);
  if (claimedName === '') return fail('malformed');
  return { ok: true, metadata: { clientId, claimedName, redirectUris: doc.redirect_uris } };
}

/**
 * A client's metadata document, fetched and checked: the URL by the
 * draft's rules and the host policy, every address its name resolves to
 * public, one fetch from the first of them with no redirect followed, a 200
 * with a JSON type, at most 5 KB within the deadline, and the document
 * itself valid and naming this exact URL as its client_id. Nothing is
 * cached: a document is read once per authorization request, never at the
 * token endpoint, and failures are never kept (draft section 6.2).
 */
export async function fetchClientMetadata(
  clientId: string,
  issuer: string,
  deps: ClientMetadataDeps,
): Promise<MetadataResult> {
  const urlProblem = clientIdProblem(clientId, issuer, deps.policy);
  if (urlProblem !== null) return fail(urlProblem);
  const url = new URL(clientId);
  const signal = (deps.deadline ?? (() => AbortSignal.timeout(FETCH_DEADLINE_MS)))();
  const address = await publicAddress(url.hostname, deps, signal);
  if (!address.ok) return address;
  const bytes = await documentBytes(url, address.value, deps, signal);
  if (!bytes.ok) return bytes;
  return checkedDocument(bytes.value, clientId);
}
