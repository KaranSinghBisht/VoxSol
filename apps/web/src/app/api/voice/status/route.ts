import { statusRoute } from '@/features/voice/server/status-route';
import { otherVoiceMethod } from '@/features/voice/server/voice-route';

const status = statusRoute();

/** Whether voice is on, and whether this user can use it now. Logic and tests: features/voice/server. */
export function GET(request: Request): Promise<Response> {
  return status(request, { env: process.env });
}

/** Every other method: 404 while voice is off, 405 in JSON while it is on. */
function other(): Response {
  return otherVoiceMethod(process.env, 'GET, HEAD');
}

export const POST = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
