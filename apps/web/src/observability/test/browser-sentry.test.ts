import { describe, expect, it } from 'vitest';
import { browserClientOptions } from '../browser/browser-sentry';
import { COLLECT_NOTHING, scrubBreadcrumb, scrubEvent } from '../scrub';
import { BROWSER_PLACEHOLDER_DSN } from '../sentry-config';

describe('browserClientOptions', () => {
  const options = browserClientOptions();

  it('holds only the placeholder DSN, never a real one', () => {
    expect(options.dsn).toBe(BROWSER_PLACEHOLDER_DSN);
    expect(options).not.toHaveProperty('environment');
    expect(options).not.toHaveProperty('release');
  });

  it('sends through our own origin, without cookies', () => {
    expect(options.tunnel).toBe('/api/monitoring/events');
    expect(options.transportOptions).toEqual({ fetchOptions: { credentials: 'omit' } });
  });

  it('catches errors only: no tracing, replay, profiling, feedback or client reports', () => {
    const names = options.integrations.map((integration) => integration.name);
    expect(names).toEqual(['GlobalHandlers', 'LinkedErrors', 'Dedupe', 'Breadcrumbs']);
    expect(options).not.toHaveProperty('tracesSampleRate');
    expect(options).not.toHaveProperty('replaysSessionSampleRate');
    expect(options).not.toHaveProperty('profileSessionSampleRate');
    expect(options.sendClientReports).toBe(false);
  });

  it('collects nothing personal and scrubs every event and breadcrumb', () => {
    expect(options.dataCollection).toBe(COLLECT_NOTHING);
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
  });
});
