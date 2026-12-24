/**
 * The authorization request the consent page is about: the parameters
 * /oauth/authorize checked and put in the URL fragment, which browsers
 * never send to a server. Anyone can write such a fragment into a link, so
 * the page only bounds the shape here; the server checks everything again
 * when the signed-in user's page sends it back (consent-open.ts), and
 * nothing in it is shown. The page keeps it in this tab's session storage
 * so a sign-in that leaves the page and comes back still finds it, and
 * takes it out of the address bar so it isn't copied or shared by accident.
 */
export interface FragmentRequest {
  readonly client_id: string;
  readonly redirect_uri: string;
  readonly code_challenge: string;
  readonly scope?: string;
  readonly state?: string;
}

const KEY = 'voxsol.connect.request';

/** Each name, required or not, and the most characters the server takes for it. */
const FIELDS = {
  client_id: { required: true, max: 256 },
  redirect_uri: { required: true, max: 512 },
  code_challenge: { required: true, max: 64 },
  scope: { required: false, max: 256 },
  state: { required: false, max: 512 },
} as const;

/** The request in a set of name-value pairs, or null for a missing or overlong part. */
function requestOf(values: (name: string) => unknown): FragmentRequest | null {
  const request: Record<string, string> = {};
  for (const [name, rule] of Object.entries(FIELDS)) {
    const value = values(name);
    if (value === null || value === undefined) {
      if (rule.required) return null;
      continue;
    }
    if (typeof value !== 'string' || value.length > rule.max) return null;
    request[name] = value;
  }
  return request as unknown as FragmentRequest;
}

/** The request in a fragment such as `#client_id=...&redirect_uri=...`, or null. */
export function requestFromFragment(hash: string): FragmentRequest | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  return requestOf((name) => params.get(name));
}

/** Where the request waits while the user signs in. */
export interface RequestMemory {
  readonly read: () => FragmentRequest | null;
  readonly write: (request: FragmentRequest) => void;
  readonly clear: () => void;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Damaged or foreign: nothing remembered.
    return null;
  }
}

/** This tab's session storage. */
export function sessionRequestMemory(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
): RequestMemory {
  return {
    read: () => {
      const stored = parsed(storage.getItem(KEY) ?? 'null');
      if (typeof stored !== 'object' || stored === null) return null;
      return requestOf((name) => (stored as Record<string, unknown>)[name]);
    },
    write: (request) => {
      try {
        storage.setItem(KEY, JSON.stringify(request));
      } catch {
        // Full: the page still has the request; only a sign-in that leaves it starts over.
      }
    },
    clear: () => {
      storage.removeItem(KEY);
    },
  };
}

/**
 * The request this page is about: the fragment's, which replaces any
 * remembered one, or the one remembered from before a sign-in.
 */
export function takeRequest(hash: string, memory: RequestMemory): FragmentRequest | null {
  const fresh = requestFromFragment(hash);
  if (fresh !== null) {
    memory.write(fresh);
    return fresh;
  }
  return memory.read();
}
