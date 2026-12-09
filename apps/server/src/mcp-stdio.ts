import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createContext } from "./context.js";
import { createMcpServer } from "./mcp.js";

const config = loadConfig();
const context = createContext(config);
const server = createMcpServer(context);
const transport = new StdioServerTransport();
// 默认不启动第二份 JobRunner，避免与主 HTTP 服务共享 SQLite 时误把运行中任务重置为 pending 造成重复扣费。
// 仅在独立无主服务模式下显式设置 MAITIAN_MCP_RUN_JOBS=1 时启用。
if (process.env.MAITIAN_MCP_RUN_JOBS === "1") {
  context.jobRunner.start();
}

const shutdown = async () => {
  context.jobRunner.stop();
  await server.close();
  context.db.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await server.connect(transport);
