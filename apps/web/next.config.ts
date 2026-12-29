import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { SECURITY_HEADERS } from './src/security/headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/**
 * The phone's pictures and the icons keep their names when they are redrawn,
 * so a browser may use its copy for a day, and for a week more while it
 * fetches the new one. Left alone, it asks for each again on every visit.
 */
const PICTURES = [
  { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The legal pages read these files at request time. The smoke test checks the traces.
  outputFileTracingIncludes: { '/\\[locale\\]/*': ['./content/legal/*.md'] },
  headers: () =>
    Promise.resolve([
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/:folder(phone|icons)/:file*', headers: PICTURES },
    ]),
};

export default withNextIntl(nextConfig);
