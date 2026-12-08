import { appsListLive, appsRevokeLive } from '@/features/mcp/server/live-user-routes';
import { methodNotAllowed } from '@/server/route-answers';

/** Connected apps: the user's connections and recent events. Works with the switch off too. */
export function GET(request: Request): Promise<Response> {
  return appsListLive(request, process.env);
}

/** Disconnect one: `{ grantId }`, effective on the app's next request. */
export function POST(request: Request): Promise<Response> {
  return appsRevokeLive(request, process.env);
}

function other(): Response {
  return methodNotAllowed('GET, HEAD, POST');
}

export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
