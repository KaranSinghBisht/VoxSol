import { speakRoute } from '@/features/voice/server/speak-route';
import { otherVoiceMethod } from '@/features/voice/server/voice-route';

const speak = speakRoute();

/** A preview's structured content to VoxSol's AI voice. Logic and tests: features/voice/server. */
export function POST(request: Request): Promise<Response> {
  return speak(request, { env: process.env });
}

/** Every other method: 404 while voice is off, 405 in JSON while it is on. */
function other(): Response {
  return otherVoiceMethod(process.env, 'POST');
}

export const GET = other;
export const HEAD = other;
export const PUT = other;
export const PATCH = other;
export const DELETE = other;
export const OPTIONS = other;
