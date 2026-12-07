import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { SECURITY_HEADERS } from './src/security/headers';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The legal pages read these files at request time. The smoke test checks the traces.
  outputFileTracingIncludes: { '/\\[locale\\]/*': ['./content/legal/*.md'] },
  headers: () => Promise.resolve([{ source: '/:path*', headers: SECURITY_HEADERS }]),
};

export default withNextIntl(nextConfig);
