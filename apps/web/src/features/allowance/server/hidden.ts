import { allowanceShown } from '../enabled';

/** The same answer as an unknown path: nothing says this route exists. */
export function allowanceNotFound(): Response {
  return Response.json(
    { error: 'not_found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}

/** False while ALLOWANCE_ENABLED is off. Callers answer 404 before any other work. */
export function allowanceOpen(): boolean {
  return allowanceShown();
}
