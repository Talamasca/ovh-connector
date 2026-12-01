import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools, TOOL_NAMES } from '../src/tools.js';
import type { SoapTransport } from '../src/ews/transport.js';
import { stubSeq } from './helpers.js';

async function connect(t: SoapTransport): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  registerTools(server, t);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const EXPECTED = [
  'create_folder',
  'get_message',
  'list_categories',
  'list_folders',
  'move_messages',
  'search_messages',
  'set_categories',
  'set_flag',
  'set_read_state',
];

describe('MCP tools', () => {
  let client: Client;
  beforeEach(async () => {
    client = await connect(stubSeq(['findfolder-deep.xml']));
  });

  it('exposes exactly the nine tools', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(EXPECTED);
    expect([...TOOL_NAMES].sort()).toEqual(EXPECTED);
  });

  it('read tools are annotated readOnly, write tools non-destructive', async () => {
    const tools = (await client.listTools()).tools;
    for (const t of tools) {
      const readOnly = ['list_folders', 'search_messages', 'get_message', 'list_categories'].includes(t.name);
      expect(t.annotations?.readOnlyHint ?? false).toBe(readOnly);
      if (!readOnly) expect(t.annotations?.destructiveHint).toBe(false);
    }
  });

  it('no tool name contains send, reply, forward, delete or draft', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of names) expect(n).not.toMatch(/send|reply|forward|delete|draft/);
  });

  it('list_folders returns JSON text', async () => {
    const r: any = await client.callTool({ name: 'list_folders', arguments: {} });
    expect(r.isError).toBeFalsy();
    const data = JSON.parse(r.content[0].text);
    expect(data.folders.map((f: any) => f.path)).toContain('Boîte de réception/Clients');
  });

  it('ToolInputError surfaces as isError with message', async () => {
    const c = await connect(stubSeq(['findfolder-deep.xml', 'getfolder-deleteditems.xml']));
    const r: any = await c.callTool({ name: 'move_messages', arguments: { ids: ['A'], folder: 'Éléments supprimés' } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/Deleted Items is not allowed/);
  });

  it('unexpected errors are hidden behind a generic message', async () => {
    const boom: SoapTransport = async () => {
      throw new Error('secret internal detail');
    };
    const c = await connect(boom);
    const r: any = await c.callTool({ name: 'list_folders', arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe('Unexpected error');
  });

  it('ids array over 100 is rejected by schema', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `id${i}`);
    const r: any = await client.callTool({ name: 'set_read_state', arguments: { ids, read: true } }).catch((e) => ({
      isError: true,
      content: [{ text: String(e) }],
    }));
    expect(r.isError).toBe(true);
  });

  it('manifest tool list matches registered tools', () => {
    const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
    expect(manifest.tools.map((t: any) => t.name).sort()).toEqual(EXPECTED);
  });

  it('manifest marks the password sensitive and maps env', () => {
    const m = JSON.parse(readFileSync('manifest.json', 'utf8'));
    expect(m.user_config.password.sensitive).toBe(true);
    expect(m.server.mcp_config.env).toEqual({
      EWS_EMAIL: '${user_config.email}',
      EWS_PASSWORD: '${user_config.password}',
      EWS_URL: '${user_config.ews_url}',
    });
  });
});
