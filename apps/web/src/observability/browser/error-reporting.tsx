'use client';

import { useEffect } from 'react';
import { startBrowserReporting } from './browser-reporter';

/**
 * Starts error reporting in the browser after the page has loaded. The
 * layout renders this only when the server has a DSN, so without one
 * Sentry's SDK never loads.
 */
export function ErrorReporting() {
  useEffect(() => {
    void startBrowserReporting();
  }, []);
  return null;
}
