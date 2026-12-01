import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { createTransport } from './ews/transport.js';
import { registerTools } from './tools.js';

declare const __VERSION__: string;
const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0-dev';

async function main(): Promise<void> {
  let cfg;
  try {
    cfg = loadConfig(process.env);
  } catch (e) {
    // stdout is the MCP channel: errors go to stderr only.
    console.error(`[exchange-ovh] configuration error: ${(e as Error).message}`);
    process.exit(1);
  }
  const server = new McpServer({ name: 'exchange-ovh', version: VERSION });
  registerTools(server, createTransport(cfg));
  await server.connect(new StdioServerTransport());
  console.error(`[exchange-ovh] ${VERSION} ready for ${cfg.email}`);
}

main().catch((e) => {
  console.error(`[exchange-ovh] fatal: ${(e as Error)?.name ?? 'Error'}`);
  process.exit(1);
});
