type Capture = (error: unknown) => void;

/**
 * Whether the server has a Sentry DSN, as the layout marks it on <html>
 * (data-error-reporting="on"); the DSN itself never reaches the page. Read
 * once, when this module first runs. global-error.tsx imports it, and
 * Next.js loads that file at startup, so this runs before React could
 * replace the page's <html> with the global error page. Anything unreadable
 * counts as off: nothing loads and nothing is sent.
 */
const REPORTING_ON =
  typeof document !== 'undefined' && document.documentElement.dataset.errorReporting === 'on';

/** The page's reporter once started: resolves to null if Sentry's chunk failed to load. */
let reporter: Promise<Capture | null> | null = null;

/**
 * Loads Sentry's browser SDK, in a chunk of its own, and starts it, when
 * reporting is on; otherwise null. Later calls change nothing. A chunk that
 * fails to load leaves the page unreported, as it was before Sentry.
 */
export function startBrowserReporting(): Promise<Capture | null> | null {
  if (!REPORTING_ON) return null;
  reporter ??= import('./browser-sentry').then(
    (module) => module.startBrowserSentry(),
    () => null,
  );
  return reporter;
}

/**
 * Reports an error an error boundary caught, starting reporting first if
 * the boundary came before ErrorReporting's effect (an error in the layout).
 * With reporting off this does nothing: nothing loads and nothing is sent.
 */
export function reportBrowserError(error: unknown): void {
  void startBrowserReporting()?.then((capture) => {
    capture?.(error);
  });
}

/**
 * Whether the browser should report what a boundary caught. A Server
 * Components error carries React's digest: the server already reported it
 * (instrumentation.ts), so the browser doesn't send it twice.
 */
export function reportsFromBrowser(error: unknown): boolean {
  return !(typeof error === 'object' && error !== null && 'digest' in error);
}
