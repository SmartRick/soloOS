import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createContext } from "./context.js";
import { createMcpServer } from "./mcp.js";

const config = loadConfig();
const context = createContext(config);
const server = createMcpServer(context);
const transport = new StdioServerTransport();
context.jobRunner.start();

const shutdown = async () => {
  context.jobRunner.stop();
  await server.close();
  context.db.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await server.connect(transport);
