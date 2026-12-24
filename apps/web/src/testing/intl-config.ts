import type { getRequestConfig } from 'next-intl/server';

type RequestConfig = ReturnType<typeof getRequestConfig>;

/**
 * For tests: what next-intl's plugin gives next-intl as its config, which is
 * the app's own (i18n/request.ts). It is loaded when first asked for, since
 * the two import each other.
 */
const config: RequestConfig = async (params) => (await import('@/i18n/request')).default(params);

export default config;
