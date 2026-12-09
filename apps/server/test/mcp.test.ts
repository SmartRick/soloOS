import { afterEach, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createContext, type AppContext } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { createMcpServer } from "../src/mcp.js";

let ctx: AppContext | undefined;
let dir: string | undefined;

afterEach(() => {
  ctx?.db.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  ctx = undefined;
  dir = undefined;
});

it("exposes the agent tool catalogue over MCP", async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-mcp-"));
  const base = loadConfig();
  ctx = createContext({
    ...base,
    demo: true,
    dataDir: dir,
    dbPath: path.join(dir, "demo.db"),
    datax: { ...base.datax, apiKey: "" },
    agent: { ...base.agent, apiKey: "" },
  });
  const server = createMcpServer(ctx);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: "maitian-test", version: "1.0.0" },
    { capabilities: {} },
  );
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "persona_list",
        "benchmark_list",
        "content_import",
        "library_list",
        "library_propose",
        "library_update",
        "folder_create",
        "publish_overview",
        "publish_episodes",
        "publish_episode_get",
        "agent_ask",
      ]),
    );
    // Must not expose write/publish execution tools over MCP
    expect(names).not.toContain("publish_run");
    expect(names).not.toContain("publish_submit");

    const pubOverview = await client.callTool({
      name: "publish_overview",
      arguments: {},
    });
    expect(pubOverview.isError).toBeFalsy();
    const pubText = (
      pubOverview.content as Array<{ type: string; text?: string }>
    )
      .map((part) => part.text ?? "")
      .join("\n");
    expect(pubText).toContain("demo-ep-");

    const pubDetail = await client.callTool({
      name: "publish_episode_get",
      arguments: { episodeId: "demo-ep-4" },
    });
    expect(pubDetail.isError).toBeFalsy();
    const detailText = (
      pubDetail.content as Array<{ type: string; text?: string }>
    )
      .map((part) => part.text ?? "")
      .join("\n");
    const parsedDetail = JSON.parse(detailText) as {
      episode?: Record<string, unknown>;
    };
    expect(parsedDetail.episode?.id).toBe("demo-ep-4");
    expect(parsedDetail.episode?.dir).toBeUndefined();

    const result = await client.callTool({
      name: "persona_list",
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ type: string; text?: string }>)
      .map((part) => part.text ?? "")
      .join("\n");
    expect(text).toContain("demo-creator");
    const bad = await client.callTool({
      name: "missing_tool",
      arguments: {},
    });
    expect(bad.isError).toBe(true);
  } finally {
    await client.close();
    await server.close();
  }
});
