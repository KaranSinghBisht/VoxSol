import 'server-only';
import { keepAccount, requestAccountDeletion } from '@voxsol/db';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { answerOk, refuse } from '@/server/route-answers';
import { writeRoute, type UserRoute } from '@/server/user-route';

/**
 * Asking and keeping take no body. Both are safe to repeat, and the app's
 * callApi sends no Idempotency-Key. Nothing here moves or freezes money, so
 * there is nothing to screen. First use is not required: an account that
 * never finished it can still be deleted.
 */
/** Codes these routes answer with, besides the kit's. */
export const DELETION_ERRORS = {
  ...KIT_ERRORS,
  /** No ask to undo: kept already. */
  nothing_to_keep: 409,
  /** This request's row was just made, so the account it replaced is already gone. */
  account_gone: 409,
} as const;

const SPEC = {
  errors: DELETION_ERRORS,
  onboarding: 'not_required',
  input: 'none',
  screening: 'none',
  idempotency: 'none',
} as const;

/** POST /api/me/deletion. The database stamps the time. The answer is when erasure is due. */
export function requestDeletionRoute(): UserRoute {
  return writeRoute({
    ...SPEC,
    name: 'me.request_deletion',
    routePath: '/api/me/deletion/route',
    handle: async (call) => {
      const due = await requestAccountDeletion(call.db, call.user.id);
      return answerOk({ deletionDate: due === null ? null : due.toISOString() });
    },
  });
}

/**
 * DELETE /api/me/deletion. Clears the ask. Does not restore what the ask
 * already ended. Nothing to undo is a 409, never a 200: after erasure this
 * request finds a fresh row, and a 200 would read as "kept".
 */
export function keepAccountRoute(): UserRoute {
  return writeRoute({
    ...SPEC,
    name: 'me.keep_account',
    routePath: '/api/me/deletion/route',
    handle: async (call) => {
      const kept = await keepAccount(call.db, call.user.id);
      if (kept) return answerOk({ deletionDate: null });
      const justMade = call.user.createdAt.getTime() === call.user.lastSeenAt.getTime();
      return refuse(justMade ? 'account_gone' : 'nothing_to_keep');
    },
  });
}
