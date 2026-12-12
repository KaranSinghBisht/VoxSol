import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { mcpSite } from '@/features/mcp/server/switch';
import { aiPausedByApp } from './ai-paused';
import { agentInboxRoute } from './routes';

type Live = (request: Request, env: EnvSource) => Promise<Response>;

/**
 * GET /api/agent. The Claude switch and the operator pause are read for
 * this request, then closed over: the route kit's handler does not see env.
 */
export const agentInboxLive: Live = (request, env) =>
  agentInboxRoute({ claudeOn: mcpSite(env, request.url).on, appPaused: aiPausedByApp(env) }, env)(
    request,
    { env },
  );
