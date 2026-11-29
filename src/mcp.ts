import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCmc } from './setup.ts';
import { TOOLS, runTool } from './tools.ts';

/**
 * MCP server (stdio) exposing the same CoinMarketCap tools to any MCP client:
 * Claude Desktop, Claude Code, Cursor... Logs go to stderr; stdout is the protocol.
 */
const cmc = createCmc();
const server = new McpServer({ name: 'cmc-market-agent', version: '0.1.0' });

for (const tool of TOOLS) {
  server.registerTool(
    tool.name,
    { description: `${tool.description} (CMC endpoint: ${tool.endpoint})`, inputSchema: tool.shape },
    async (args: Record<string, unknown>) => {
      const result = await runTool(cmc, tool.name, args);
      return {
        isError: !result.ok,
        content: [{ type: 'text' as const, text: JSON.stringify(result.ok ? result.data : result.error, null, 2) }],
      };
    },
  );
}

await server.connect(new StdioServerTransport());
console.error(`cmc-market-agent MCP server ready with ${TOOLS.length} tools`);
