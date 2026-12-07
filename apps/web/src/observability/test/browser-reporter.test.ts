import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.fn();
const startBrowserSentry = vi.fn(() => capture);
vi.mock('../browser/browser-sentry', () => ({ startBrowserSentry }));

/**
 * A fresh module with the page's <html> marked as the layout marks it: the
 * reporter reads the mark once, when it first runs.
 */
async function load(mark?: string) {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { errorReporting: mark } } });
  return import('../browser/browser-reporter');
}

/** Lets the dynamic import and the report's promise settle. */
async function settle(): Promise<void> {
  await vi.dynamicImportSettled();
  await Promise.resolve();
}

describe('the browser reporter', () => {
  beforeEach(() => {
    capture.mockClear();
    startBrowserSentry.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads nothing and reports nothing when the page is not marked (no DSN)', async () => {
    const { reportBrowserError, startBrowserReporting } = await load();
    expect(startBrowserReporting()).toBeNull();
    reportBrowserError(new Error('boom'));
    await settle();
    expect(startBrowserSentry).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('counts only "on" as on', async () => {
    const { startBrowserReporting } = await load('yes');
    expect(startBrowserReporting()).toBeNull();
  });

  it('reads nothing outside a browser', async () => {
    vi.resetModules();
    const { startBrowserReporting } = await import('../browser/browser-reporter');
    expect(startBrowserReporting()).toBeNull();
  });

  it('starts Sentry once, however often it is asked', async () => {
    const { startBrowserReporting } = await load('on');
    void startBrowserReporting();
    void startBrowserReporting();
    await settle();
    expect(startBrowserSentry).toHaveBeenCalledTimes(1);
  });

  it('reports what a boundary caught, starting Sentry first if nothing had (a layout error)', async () => {
    const { reportBrowserError } = await load('on');
    const error = new Error('boom');
    reportBrowserError(error);
    await settle();
    expect(startBrowserSentry).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(error);
  });

  it("leaves a server error's digest to the server, which reported it", async () => {
    const { reportsFromBrowser } = await load('on');
    expect(reportsFromBrowser(Object.assign(new Error('x'), { digest: '123' }))).toBe(false);
    expect(reportsFromBrowser(new Error('x'))).toBe(true);
    expect(reportsFromBrowser('thrown string')).toBe(true);
  });
});
