import { attachDeletionDate } from '@/features/account-deletion/server/attach-deletion';
import { handleMeRequest } from '@/features/auth/server/me-handler';

/** Who is signed in, plus when the account will be deleted once onboarding is known. */
export function GET(request: Request): Promise<Response> {
  return attachDeletionDate(handleMeRequest(request, { env: process.env }), process.env);
}
