import { PageDocument } from './page-dom';

/**
 * React decides as it loads whether it is in a browser, and from that how it
 * will hear typing. So it is shown a page for that moment, and only then: the
 * app's own code asks the same question, and answers it for itself.
 */
async function loadInAPage() {
  const globals = globalThis as { document?: unknown; window?: unknown };
  const before = { document: globals.document, window: globals.window };
  const document = new PageDocument();
  Object.assign(globals, { document, window: { document } });
  try {
    return await import('react-dom/client');
  } finally {
    for (const name of ['document', 'window'] as const) {
      if (before[name] === undefined) Reflect.deleteProperty(globals, name);
      else globals[name] = before[name];
    }
  }
}

/** For tests: React's own client, which run-hook.tsx and open-page.tsx both use. */
export const { createRoot } = await loadInAPage();
