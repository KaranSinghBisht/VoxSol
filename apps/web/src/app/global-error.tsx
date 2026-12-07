'use client';

import { useEffect, type CSSProperties } from 'react';
import { reportBrowserError, reportsFromBrowser } from '@/observability/browser/browser-reporter';

interface GlobalErrorProps {
  readonly error: unknown;
  /** Fetches the page again and renders it. */
  readonly retry: () => void;
}

/*
 * This page replaces the root layout, so it gets neither the app's CSS nor
 * its translations. Its styles are inline attributes, which the CSP allows
 * (style-src has 'unsafe-inline' and no nonce), and system colours follow
 * the device's light or dark mode.
 */
const PAGE: CSSProperties = {
  margin: 0,
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  gap: '1rem',
  padding: '0 1.25rem',
  maxWidth: '28rem',
  marginInline: 'auto',
  fontFamily: 'system-ui, sans-serif',
  colorScheme: 'light dark',
  background: 'Canvas',
  color: 'CanvasText',
};
const BUTTON: CSSProperties = {
  alignSelf: 'flex-start',
  minHeight: '2.75rem',
  padding: '0 1.25rem',
  borderRadius: '0.5rem',
  font: 'inherit',
  fontWeight: 600,
};

/**
 * Shown when the root layout itself fails, which error.tsx can't catch. The
 * locale isn't known here, so the short message is in English and Hindi.
 * The error is reported once reporting is on, and never shown.
 */
export default function GlobalError({ error, retry }: GlobalErrorProps) {
  useEffect(() => {
    if (reportsFromBrowser(error)) reportBrowserError(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={PAGE}>
        <title>VoxSol</title>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Something went wrong</h1>
        <p style={{ margin: 0 }}>Please try again in a moment.</p>
        <p lang="hi" style={{ margin: 0 }}>
          कुछ गड़बड़ हो गई। कृपया थोड़ी देर बाद फिर कोशिश करें।
        </p>
        <button type="button" style={BUTTON} onClick={retry}>
          Try again / <span lang="hi">फिर कोशिश करें</span>
        </button>
      </body>
    </html>
  );
}
