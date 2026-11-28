import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../apps/server/src/config.js";
import { createContext } from "../apps/server/src/context.js";
import type { AgentStreamEvent } from "../packages/agent/src/index.js";

type Scenario = "strategy" | "library" | "import" | "vision";

const requested = (process.env.EVAL_SCENARIOS ?? "strategy,library")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean) as Scenario[];
const model = process.env.EVAL_MODEL ?? "deepseek-flash";
const base = loadConfig();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-agent-eval-"));
const ctx = createContext({
  ...base,
  demo: true,
  dataDir: dir,
  dbPath: path.join(dir, "eval.db"),
  datax: { ...base.datax, apiKey: process.env.DATAXAPI_API_KEY ?? "" },
  agent: {
    ...base.agent,
    provider: process.env.EVAL_PROVIDER ?? "deepseek",
    model,
    apiKey:
      process.env.DEEPSEEK_API_KEY ??
      process.env.AGENT_API_KEY ??
      base.agent.apiKey,
    baseUrl: "",
  },
});

const personaId = "demo-creator";
const libraryItem = ctx.core.library.list(personaId)[0]!;

const scenarios: Record<
  Scenario,
  { prompt: string; images?: string[]; check: () => unknown }
> = {
  strategy: {
    prompt:
      "先看我的画像和对标账号，告诉我这个号现在最该学什么、最不该学什么。要具体到账号和数据，并给一个下一步。",
    check: () => ({
      benchmarks: ctx.core.benchmarks.list(personaId).length,
      posts: ctx.core.posts.listByPersona(personaId, 100).length,
    }),
  },
  library: {
    prompt: `读取内容库条目 ${libraryItem.id}，把“我的稿件”正文改写成一段 120 字以内的口播开头：用一个具体问题开场，再承诺给出三个检查步骤。保留原有来源备注和文件夹，不要改阶段。写完后告诉我新版本号。`,
    check: () => {
      const item = ctx.core.library.get(libraryItem.id);
      return {
        revision: item?.revision,
        body: item?.body,
        notesKept: item?.notes === libraryItem.notes,
        folderKept: item?.folderId === libraryItem.folderId,
        status: item?.status,
      };
    },
  },
  import: {
    prompt: `把这个链接里的作品和博主资料看一下，把作品加入内容库的「Agent评估」文件夹，并告诉我作者是谁、粉丝多少、这条内容值不值得学。链接：${process.env.EVAL_URL ?? ""}`,
    check: () => {
      const item = ctx.core.library
        .list(personaId)
        .find((entry) => entry.folderId != null);
      return {
        library: item
          ? {
              id: item.id,
              title: item.title,
              cover: Boolean(item.coverUrl),
              folderId: item.folderId,
            }
          : null,
        folders: ctx.core.library.listFolders(personaId).map((folder) => folder.name),
      };
    },
  },
  vision: {
    prompt:
      "看这张图，告诉我图上的文字和你看到的版式。然后结合我的画像，判断它作为内容封面有没有问题。",
    images: process.env.EVAL_IMAGE
      ? [`data:image/png;base64,${fs.readFileSync(process.env.EVAL_IMAGE).toString("base64")}`]
      : [],
    check: () => ({ imageBytes: process.env.EVAL_IMAGE ? fs.statSync(process.env.EVAL_IMAGE).size : 0 }),
  },
};

const results: Array<Record<string, unknown>> = [];
try {
  for (const name of requested) {
    if (!(name in scenarios)) continue;
    if (name === "import" && !process.env.EVAL_URL) {
      results.push({ scenario: name, skipped: "EVAL_URL is not set" });
      continue;
    }
    if (name === "vision" && !process.env.EVAL_IMAGE) {
      results.push({ scenario: name, skipped: "EVAL_IMAGE is not set" });
      continue;
    }
    const scenario = scenarios[name];
    const events: AgentStreamEvent[] = [];
    const started = Date.now();
    let error = "";
    try {
      await ctx.agent.run({
        personaId,
        messages: [
          {
            role: "user",
            content: scenario.prompt,
            images: scenario.images,
          },
        ],
        onEvent: (event) => events.push(event),
      });
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    }
    const answer = events.filter((event) => event.type === "text").at(-1)?.text ?? "";
    const tools = [
      ...new Set(
        events
          .filter((event): event is Extract<AgentStreamEvent, { type: "tool" }> => event.type === "tool")
          .map((event) => event.name),
      ),
    ];
    results.push({
      scenario: name,
      model,
      durationMs: Date.now() - started,
      tools,
      error,
      answer,
      state: scenario.check(),
      checks: {
        usedTools: tools.length > 0,
        hasAnswer: answer.length > 80,
        noError: !error,
      },
    });
  }
  const outDir = path.resolve("data", "eval");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `agent-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ report: file, results }, null, 2));
} finally {
  ctx.db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
