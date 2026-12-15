import { askRoute, otherAskMethod } from '@/features/ask/server/ask-route';

const read = askRoute();

/** A request the rules couldn't read, to a typed suggestion. Logic and tests: features/ask/server. */
export function POST(request: Request): Promise<Response> {
  return read(request, { env: process.env });
}

/** Every other method: 404 while the model is off, 405 in JSON while it is on. */
function other(): Response {
  return otherAskMethod(process.env);
}

export const GET = other;
export const HEAD = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
