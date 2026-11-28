import type { FastifyInstance, FastifyRequest } from "fastify";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AppContext } from "../context.js";
import { createMcpServer } from "../mcp.js";

function isLoopback(request: FastifyRequest): boolean {
  const ip = request.ip;
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip === "localhost"
  );
}

function authorized(ctx: AppContext, request: FastifyRequest): boolean {
  const expected = ctx.config.mcp.token.trim();
  if (!expected) return isLoopback(request);
  const header = request.headers.authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] === expected;
}

export function registerMcpRoute(app: FastifyInstance, ctx: AppContext): void {
  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp",
    handler: async (request, reply) => {
      if (!authorized(ctx, request)) {
        return reply
          .status(401)
          .header(
            "www-authenticate",
            'Bearer realm="maitian", error="invalid_token"',
          )
          .send({
            error: "unauthorized",
            message: ctx.config.mcp.token
              ? "MCP 需要 Authorization: Bearer <MAITIAN_MCP_TOKEN>"
              : "未设置 MAITIAN_MCP_TOKEN 时只允许本机访问",
          });
      }
      reply.hijack();
      const server = createMcpServer(ctx);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      let closed = false;
      const close = async () => {
        if (closed) return;
        closed = true;
        try {
          await transport.close();
        } catch {
          // The response may already be closed by the client.
        }
        try {
          await server.close();
        } catch {
          // Same as above.
        }
      };
      reply.raw.on("close", () => void close());
      reply.raw.on("finish", () => void close());
      try {
        await server.connect(transport);
        await transport.handleRequest(
          request.raw,
          reply.raw,
          request.body,
        );
      } catch (error) {
        app.log.error({ err: error }, "MCP request failed");
        if (!reply.raw.writableEnded) {
          reply.raw.writeHead(500, { "content-type": "application/json" });
          reply.raw.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32603, message: "MCP request failed" },
              id: null,
            }),
          );
        }
        await close();
      }
    },
  });
}
