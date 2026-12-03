import { handlePortfolioRequest } from '@/features/portfolio/server/portfolio-handler';

/** A wallet's balances in one currency. The logic and its tests live in features/portfolio/server/portfolio-handler.ts. */
export function GET(request: Request): Promise<Response> {
  return handlePortfolioRequest(request, { env: process.env });
}
