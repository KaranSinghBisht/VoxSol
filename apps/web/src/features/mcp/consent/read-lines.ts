/**
 * What a connection can read, as the consent page says it: one line for
 * each read tool (server/tools/registry.ts), some sharing one. A test holds
 * the two lists together, so a new tool cannot go unmentioned.
 */
export const READ_LINES = {
  get_portfolio: 'readBalances',
  get_quote: 'readBalances',
  list_contacts: 'readContacts',
  get_limits: 'readLimits',
  find_token: 'readTokens',
  get_activity: 'readActivity',
  get_approval_status: 'readApprovals',
} as const;
