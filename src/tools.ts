import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SoapTransport } from './ews/transport.js';
import { listFolders, createFolder } from './ews/folders.js';
import { searchMessages, getMessage, LIMIT_DEFAULT, LIMIT_MAX } from './ews/messages.js';
import { moveMessages, setReadState, setFlag, MAX_BATCH } from './ews/mutations.js';
import { listCategories, setCategories } from './ews/categories.js';
import { EwsError, ToolInputError } from './errors.js';

export const TOOL_NAMES = [
  'list_folders',
  'search_messages',
  'get_message',
  'list_categories',
  'move_messages',
  'create_folder',
  'set_categories',
  'set_read_state',
  'set_flag',
] as const;

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const data = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] };
  } catch (e) {
    if (e instanceof ToolInputError || e instanceof EwsError) {
      return { content: [{ type: 'text', text: e.message }], isError: true };
    }
    // Never echo unknown errors: they may carry request content.
    console.error(`[exchange-ovh] unexpected error: ${(e as Error)?.name ?? 'Error'}`);
    return { content: [{ type: 'text', text: 'Unexpected error' }], isError: true };
  }
}

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const ids = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_BATCH)
  .describe(`Message ids from search_messages (1 to ${MAX_BATCH}).`);

export function registerTools(server: McpServer, t: SoapTransport): void {
  server.registerTool(
    'list_folders',
    {
      title: 'List mail folders',
      description:
        'List every mail folder of the mailbox with its path (e.g. "Boîte de réception/Clients"), id, total and unread counts.',
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ folders: await listFolders(t) })),
  );

  server.registerTool(
    'search_messages',
    {
      title: 'Search messages',
      description:
        'Search messages in one folder (default: inbox), newest first. Returns summaries only (no full body); ' +
        'use get_message to read one. All filters are optional and combined with AND. ' +
        'Page with offset/nextOffset.',
      inputSchema: {
        folder: z.string().optional().describe('Folder path or id from list_folders. Default: inbox.'),
        text: z.string().optional().describe('Words to find in the subject or body.'),
        from: z.string().optional().describe('Part of the sender name or email address.'),
        since: z.string().optional().describe('Received on or after this date, YYYY-MM-DD.'),
        until: z.string().optional().describe('Received on or before this date, YYYY-MM-DD.'),
        unread: z.boolean().optional().describe('true: only unread; false: only read.'),
        category: z.string().optional().describe('Only messages with this category.'),
        flagged: z.boolean().optional().describe('true: only flagged; false: only not flagged.'),
        offset: z.number().int().min(0).optional().describe('Start position for paging. Default 0.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(LIMIT_MAX)
          .optional()
          .describe(`Page size, default ${LIMIT_DEFAULT}, max ${LIMIT_MAX}.`),
      },
      annotations: READ,
    },
    (args) => run(() => searchMessages(t, args)),
  );

  server.registerTool(
    'get_message',
    {
      title: 'Read a message',
      description:
        'Read one message as plain text (body capped at 20 000 characters), with recipients and the list of attachments (names, types and sizes only).',
      inputSchema: { id: z.string().min(1).describe('Message id from search_messages.') },
      annotations: READ,
    },
    ({ id }) => run(() => getMessage(t, id)),
  );

  server.registerTool(
    'list_categories',
    {
      title: 'List categories',
      description:
        "List the mailbox's existing categories (name and color). Only these can be added to messages; this tool never creates categories.",
      inputSchema: {},
      annotations: READ,
    },
    () => run(async () => ({ categories: await listCategories(t) })),
  );

  server.registerTool(
    'move_messages',
    {
      title: 'Move messages',
      description:
        'Move messages to a folder. Moving to Deleted Items, Junk Email or Outbox (or their subfolders) is refused: this connector never deletes or sends mail. ' +
        'Message ids change after a move; use newIds from the result.',
      inputSchema: {
        ids,
        folder: z.string().min(1).describe('Target folder path or id from list_folders.'),
      },
      annotations: { ...WRITE, idempotentHint: false },
    },
    (args) => run(() => moveMessages(t, args.ids, args.folder)),
  );

  server.registerTool(
    'create_folder',
    {
      title: 'Create a folder',
      description: 'Create a mail subfolder. Returns the new folder with its path and id.',
      inputSchema: {
        parent: z.string().min(1).describe('Parent folder path or id from list_folders.'),
        name: z.string().min(1).max(255).describe('New folder name (no "/").'),
      },
      annotations: { ...WRITE, idempotentHint: false },
    },
    (args) => run(() => createFolder(t, args.parent, args.name)),
  );

  server.registerTool(
    'set_categories',
    {
      title: 'Add or remove categories',
      description:
        'Add and/or remove categories on messages. Added categories must already exist (see list_categories); ' +
        'other categories already on the messages are kept.',
      inputSchema: {
        ids,
        add: z.array(z.string().min(1)).optional().describe('Existing category names to add.'),
        remove: z.array(z.string().min(1)).optional().describe('Category names to remove.'),
      },
      annotations: { ...WRITE, idempotentHint: true },
    },
    (args) => run(() => setCategories(t, args.ids, args.add ?? [], args.remove ?? [])),
  );

  server.registerTool(
    'set_read_state',
    {
      title: 'Mark read or unread',
      description: 'Mark messages as read or unread.',
      inputSchema: { ids, read: z.boolean().describe('true: mark as read; false: mark as unread.') },
      annotations: { ...WRITE, idempotentHint: true },
    },
    (args) => run(() => setReadState(t, args.ids, args.read)),
  );

  server.registerTool(
    'set_flag',
    {
      title: 'Set follow-up flag',
      description: 'Set the follow-up flag of messages: flagged, complete, or none (clear).',
      inputSchema: { ids, state: z.enum(['none', 'flagged', 'complete']) },
      annotations: { ...WRITE, idempotentHint: true },
    },
    (args) => run(() => setFlag(t, args.ids, args.state)),
  );
}
