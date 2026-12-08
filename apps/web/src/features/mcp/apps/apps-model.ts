import type { AppEvent, AppsResponse } from './apps-api';

/** Keys under "ConnectedApps.event" in the message files. */
export type EventKey =
  | 'connected'
  | 'revokedUser'
  | 'revokedClient'
  | 'revokedOperator'
  | 'replaced'
  | 'unfinishedCancelled'
  | 'mismatch'
  | 'reusedCode'
  | 'reusedRefresh';

/** What one event says: a fixed sentence about the client, by its compiled name. */
export function eventKey(event: AppEvent): EventKey {
  if (event.kind === 'connected') return 'connected';
  if (event.kind === 'reused') return event.token === 'code' ? 'reusedCode' : 'reusedRefresh';
  switch (event.by) {
    case 'user':
      return 'revokedUser';
    case 'client':
      return 'revokedClient';
    case 'mismatch':
      return 'mismatch';
    case 'operator':
      return 'revokedOperator';
    case 'replaced':
      return event.connected ? 'replaced' : 'unfinishedCancelled';
  }
}

/**
 * Whether the card shows at all: while connecting is offered, or while
 * there is a connection or its history to show. With the switch off and
 * nothing ever connected, the home screen stays as it was.
 */
export function cardShows(apps: AppsResponse): boolean {
  return apps.offer !== null || apps.apps.length > 0 || apps.events.length > 0;
}

/** The one-line command for Claude Code, from the connector address the server gave. */
export function claudeCodeCommand(connectorUrl: string): string {
  return `claude mcp add --transport http voxsol ${connectorUrl}`;
}
