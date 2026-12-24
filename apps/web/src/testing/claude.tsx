import { ConsentAccount } from '@/features/mcp/consent/consent-account';
import { requestFromFragment } from '@/features/mcp/consent/request-fragment';
import { rpcMessage } from '@/features/mcp/server/test/mcp-client';
import { CLAUDE, locationOf, pkce } from '@/features/mcp/server/test/support';
import { APP_ID } from '@/server/test/support/route-requests';
import { openPage, type Page, type PageOptions } from './open-page';
import { ORIGIN } from './site';

type Input = Readonly<Record<string, unknown>>;

/** What a tool told Claude. */
export interface Told {
  /** The answer's status: 200, 401 once it is cut off, 403 for a tool it was not allowed. */
  readonly status: number;
  /** Whether the tool said no. */
  readonly refused: boolean;
  /** The sentence Claude reads, when there is one. */
  readonly words: string;
  /** The fields Claude reads, when there are any. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** All of it as text, to look for what must not be there. */
  readonly all: string;
}

/** Claude, once a person has connected it. */
export interface Claude {
  readonly uses: (tool: string, input?: Input) => Promise<Told>;
}

interface ToolResult {
  readonly isError?: boolean;
  readonly content?: readonly { readonly text?: string }[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
}

async function told(response: Response): Promise<Told> {
  const { status } = response;
  if (!response.ok) {
    return { status, refused: true, words: '', fields: {}, all: await response.text() };
  }
  const message = await rpcMessage(response);
  const { isError = false, content = [], structuredContent = {} } = message.result as ToolResult;
  const words = content.map(({ text = '' }) => text).join(' ');
  return {
    status,
    refused: isError,
    words,
    fields: structuredContent,
    all: JSON.stringify(message),
  };
}

/** One call from Claude's servers, as they send it. */
function claudeWith(token: string): Claude {
  return {
    uses: async (name, input = {}) => {
      const headers = {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-11-25',
        authorization: `Bearer ${token}`,
      };
      const params = { name, arguments: input };
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
      return told(await fetch('/mcp', { method: 'POST', headers, body }));
    },
  };
}

/** What the browser was sent back to Claude with, and what Claude makes of it. */
export interface Returned {
  /** The address, with Claude's code or the reason there is none. */
  readonly to: URL;
  /** Claude's servers swap the code for their key. */
  readonly connects: () => Promise<Claude>;
}

/** VoxSol's page for connecting Claude, open in the person's browser. */
export interface Connecting {
  readonly page: Page;
  /** Once they have decided: where the browser goes next. */
  readonly returns: () => Promise<Returned>;
  /** Whether the browser is still on VoxSol's page. */
  readonly stays: () => boolean;
}

async function swapped(code: string, verifier: string): Promise<Claude> {
  const fields = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: CLAUDE.redirectUri,
    code_verifier: verifier,
    client_id: CLAUDE.clientId,
    resource: `${ORIGIN}/mcp`,
  };
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  const body = new URLSearchParams(fields).toString();
  const response = await fetch('/oauth/token', { method: 'POST', headers, body });
  if (!response.ok) throw new Error(`Claude got no key: ${await response.text()}`);
  return claudeWith(((await response.json()) as { access_token: string }).access_token);
}

/** The person pressed Connect in Claude: their browser lands on VoxSol's page for it. */
export async function fromClaude({
  locale,
  scope = 'read propose',
}: Pick<PageOptions, 'locale'> & { readonly scope?: string } = {}): Promise<Connecting> {
  const { verifier, challenge } = pkce();
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLAUDE.clientId,
    redirect_uri: CLAUDE.redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/mcp`,
    scope,
    state: 'claude-state-1',
  });
  const link = locationOf(await fetch(`/oauth/authorize?${query.toString()}`));
  const request = requestFromFragment(link.hash);
  if (request === null) throw new Error(`No request came with ${link.pathname}.`);
  let left: string | null = null;
  const assign = (url: string) => {
    left = url;
  };
  Object.assign(window, { location: { assign } });
  const memory = { read: () => request, write: () => undefined, clear: () => undefined };
  const page = await openPage(<ConsentAccount appId={APP_ID} request={request} memory={memory} />, {
    locale,
  });
  return {
    page,
    stays: () => left === null,
    returns: async () => {
      await page.until(() => left !== null);
      const to = new URL(left ?? '');
      return { to, connects: () => swapped(to.searchParams.get('code') ?? '', verifier) };
    },
  };
}

/** The saved contact Claude knows by this name, as it refers to them. */
async function refOf(claude: Claude, name: string): Promise<string> {
  const { fields } = await claude.uses('list_contacts');
  const contacts = fields.contacts as readonly { readonly ref: string; readonly label: string }[];
  const contact = contacts.find(({ label }) => label === name);
  if (contact === undefined) throw new Error(`Claude knows no ${name}.`);
  return contact.ref;
}

/** Claude finds a contact by name, and asks to pay them. */
export async function asksToPay(claude: Claude, name: string, payment: Input): Promise<Told> {
  const contact = await refOf(claude, name);
  return claude.uses('propose_send', { token: 'USDC', contact, ...payment });
}

/** Where Claude is told its latest request stands. */
export async function standing(claude: Claude): Promise<string | undefined> {
  const { fields } = await claude.uses('get_approval_status');
  return (fields.requests as readonly { readonly status: string }[])[0]?.status;
}

/** Claude, connected with everything it may be given, and the page closed again. */
export async function connectedClaude(): Promise<Claude> {
  const { page, returns } = await fromClaude();
  await page.reads('Connect Claude to VoxSol?');
  await page.press('Allow');
  const claude = await (await returns()).connects();
  await page.leave();
  return claude;
}
