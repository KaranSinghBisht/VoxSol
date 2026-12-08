import 'server-only';
import { z } from 'zod';
import {
  answered,
  masked,
  READ_ONLY,
  structured,
  type ToolContext,
  type ToolDefinition,
} from './tool-kit';

export const ContactsOutput = z.strictObject({
  contacts: z.array(z.strictObject({ name: z.string(), address: z.string() })),
});
export type ContactsOutput = z.infer<typeof ContactsOutput>;

async function readContacts(context: ToolContext) {
  const contacts = await context.deps.contacts(context.userId);
  return structured({
    contacts: contacts.map((contact) => ({ name: contact.name, address: masked(contact.address) })),
  });
}

/**
 * `list_contacts`: names and shortened addresses only. The names are what
 * the server stores from the user's signed changes; the app checks the
 * whole signed book against the user's wallet before it uses any contact,
 * which this tool does not, so its description says where verification
 * happens. A full address never leaves: a model can't copy one into a send.
 */
export const LIST_CONTACTS: ToolDefinition = {
  name: 'list_contacts',
  scope: 'read',
  register: (server, context, options) => {
    server.registerTool(
      'list_contacts',
      {
        title: 'VoxSol contacts',
        description:
          "The names of the user's saved contacts, each with a shortened address. Read from the server's copy of the address book; the VoxSol app verifies a contact before any payment uses it.",
        inputSchema: z.strictObject({}),
        outputSchema: ContactsOutput,
        annotations: READ_ONLY,
        ...options,
      },
      () =>
        answered(
          context,
          'mcp.contacts_failed',
          'Contacts are not available right now. Try again in a minute.',
          () => readContacts(context),
        ),
    );
  },
};
