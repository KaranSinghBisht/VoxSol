/** The parts of a <script> element this reads. */
export interface NonceCarrier {
  /** The nonce, kept here once the browser hides the attribute's value. */
  readonly nonce?: string;
  getAttribute(name: string): string | null;
}

/** 128 bits in base64, the shape createNonce() in csp.ts makes. */
const NONCE_SHAPE = /^[A-Za-z0-9+/]{22}==$/;

/**
 * The CSP nonce on the page's own scripts, for a script the page adds later
 * that wants one (Privy's CAPTCHA loader, through config.scriptNonce).
 *
 * The nonce is read from the page rather than passed down from the server
 * because the page's policy is fixed when the document loads. A switch of
 * language is a client-side navigation: its server render runs through
 * proxy.ts again and gets a new nonce, which the document's policy has never
 * seen. The page's own scripts carry the one it has.
 *
 * Browsers hide a nonce attribute's value once the page has loaded (it reads
 * as "") and keep it in the `nonce` property. Safari before 15.4 has no such
 * property and still shows the attribute; it is also the browser that knows
 * nonces but not 'strict-dynamic', where the nonce matters most.
 */
export function findPageNonce(scripts: Iterable<NonceCarrier>): string | undefined {
  for (const script of scripts) {
    const nonce = script.nonce || script.getAttribute('nonce');
    if (nonce && NONCE_SHAPE.test(nonce)) return nonce;
  }
  return undefined;
}

/**
 * Next.js's own scripts: its chunks, which React renders into <head> with
 * the nonce, from /_next/static/. Markup injected into the page body can't
 * become a child of <head>, so it can't put a value of its own first. The
 * chunks Next.js loads later go into <head> too, but without a nonce (the
 * policy's 'strict-dynamic' trusts them), so findPageNonce passes over them.
 */
export const NEXT_SCRIPTS = 'head > script[src^="/_next/static/"]';

/** The nonce of the open page, from Next.js's own scripts, or undefined outside a browser. */
export function readPageNonce(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return findPageNonce(document.querySelectorAll(NEXT_SCRIPTS));
}
