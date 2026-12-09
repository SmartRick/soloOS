import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AGENT_REFERENCE_TYPES,
  PLATFORM_LABELS,
  PUBLISH_PLATFORM_LABELS,
  agentReferenceSchema,
  type AgentReferenceType,
  type Platform,
  type PublishPlatform,
} from "@maitian/shared";
import { ConversationRunConflictError } from "../agent-runs.js";
import type { AppContext } from "../context.js";
import { HttpError, notFound } from "../http.js";

const chatBody = z.object({
  personaId: z.string().min(1),
  contentId: z.number().int().positive().optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        images: z.array(z.string().max(12_000_000)).max(6).optional(),
        references: z.array(agentReferenceSchema).max(20).optional(),
      }),
    )
    .min(1),
});

const referenceQuery = z.object({
  q: z.string().max(120).optional(),
  type: z.enum(AGENT_REFERENCE_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(300).optional(),
});

const STAGE_LABEL: Record<string, string> = {
  saved: "已收藏",
  scripting: "写稿中",
  used: "已用过",
  archived: "已归档",
};

const INSIGHT_KIND_LABEL: Record<string, string> = {
  rule: "规律",
  pattern: "规律",
  hypothesis: "假设",
  angle: "角度",
  audience: "受众",
  pitfall: "避坑",
  note: "笔记",
};

function fmtCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "–";
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)}亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}万`;
  return String(Math.round(value));
}

function platformLabel(raw: string): string {
  const base = raw.includes("@") ? raw.split("@")[0]! : raw;
  const suffix = raw.includes("@") ? ` · ${raw.split("@").slice(1).join("@")}` : "";
  const label =
    PLATFORM_LABELS[base as Platform] ??
    PUBLISH_PLATFORM_LABELS[base as PublishPlatform] ??
    base;
  return `${label}${suffix}`;
}

export interface AgentReferenceCandidate {
  type: AgentReferenceType;
  id: string;
  label: string;
  description: string;
  meta: string;
  searchText: string;
}

export function registerAgentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  app.get("/api/personas/:personaId/agent/references", async (request) => {
    const { personaId } = z
      .object({ personaId: z.string().min(1) })
      .parse(request.params);
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    const query = referenceQuery.parse(request.query ?? {});
    const q = (query.q ?? "").trim().toLowerCase();
    const limit = query.limit ?? 150;

    const all: AgentReferenceCandidate[] = [];

    for (const item of ctx.core.library.list(personaId)) {
      if (item.status === "archived") continue;
      const label = (item.title || `内容 ${item.id}`).trim();
      const stage = STAGE_LABEL[item.status] ?? item.status;
      all.push({
        type: "library",
        id: String(item.id),
        label,
        description: `${stage} · r${item.revision}${item.angle ? ` · ${item.angle.slice(0, 28)}` : ""}`,
        meta: stage,
        searchText: `${label} ${item.angle} ${stage}`.toLowerCase(),
      });
    }

    for (const work of ctx.core.publishRepo
      .accountVideos({ limit: 150 })
      .filter((row) => row.active)) {
      const pLabel = platformLabel(work.platform);
      const day = work.publishedAt ? work.publishedAt.slice(0, 10) : "";
      const metrics = [
        work.views != null ? `${fmtCount(work.views)} 播放` : "",
        work.likes != null ? `${fmtCount(work.likes)} 赞` : "",
        day,
      ]
        .filter(Boolean)
        .join(" · ");
      all.push({
        type: "account_work",
        id: `${work.platform}:${work.id}`,
        label: work.title.trim() || work.id,
        description: `${pLabel}${metrics ? ` · ${metrics}` : ""}`,
        meta: pLabel,
        searchText: `${work.title} ${pLabel} ${work.platform} ${work.id}`.toLowerCase(),
      });
    }

    for (const ep of ctx.core.publishRepo.episodes().slice(0, 80)) {
      const tasks = ctx.core.publishRepo.getTasks(ep.id);
      const latest = new Map<string, number>();
      for (const m of ctx.core.publishRepo.metricsForEpisode(ep.id, 100)) {
        if (!latest.has(m.platform) && m.views != null) latest.set(m.platform, m.views);
      }
      const totalViews = [...latest.values()].reduce((sum, v) => sum + v, 0);
      const pubCount = tasks.filter((t) => t.state === "published").length;
      const prefix = ep.episode != null ? `第${ep.episode}期 ` : "";
      const label = `${prefix}${ep.name || ep.id}`.trim();
      const parts = [
        `${pubCount}/${tasks.length} 平台已发`,
        totalViews > 0 ? `${fmtCount(totalViews)} 播放` : "",
        ep.schedule ? ep.schedule.slice(0, 10) : "",
      ].filter(Boolean);
      all.push({
        type: "episode",
        id: ep.id,
        label,
        description: parts.join(" · ") || "发布工程",
        meta: ep.episode != null ? `第${ep.episode}期` : "发布期数",
        searchText: `${label} ${ep.id}`.toLowerCase(),
      });
    }

    for (const account of ctx.core.benchmarks.list(personaId)) {
      const pLabel = platformLabel(account.platform);
      all.push({
        type: "benchmark",
        id: String(account.id),
        label: account.name,
        description: `${pLabel} · ${fmtCount(account.followers)} 粉丝 · ${account.postCount} 条作品`,
        meta: pLabel,
        searchText: `${account.name} ${pLabel} ${account.tags.join(" ")} ${account.note}`.toLowerCase(),
      });
    }

    const seenPosts = new Set<string>();
    const addPost = (post: {
      platform: Platform;
      postId: string;
      title: string;
      authorName: string;
      metrics: { views: number | null; likes: number | null };
    }) => {
      const key = `${post.platform}:${post.postId}`;
      if (seenPosts.has(key)) return;
      seenPosts.add(key);
      const pLabel = platformLabel(post.platform);
      const stat =
        post.metrics.views != null
          ? `${fmtCount(post.metrics.views)} 播放`
          : post.metrics.likes != null
            ? `${fmtCount(post.metrics.likes)} 赞`
            : "";
      const label = (post.title || post.postId).trim();
      all.push({
        type: "post",
        id: key,
        label,
        description: [pLabel, post.authorName, stat].filter(Boolean).join(" · "),
        meta: pLabel,
        searchText: `${label} ${post.authorName} ${pLabel}`.toLowerCase(),
      });
    };
    for (const rec of ctx.core.recommendations.list(personaId).slice(0, 40)) {
      if (rec.post) addPost(rec.post);
    }
    for (const post of ctx.core.posts.listByPersona(personaId, 60)) {
      addPost(post);
    }

    for (const insight of ctx.core.insights.list(personaId, 50)) {
      const kindLabel = INSIGHT_KIND_LABEL[insight.kind] ?? insight.kind;
      const statement = insight.statement.replace(/\s+/g, " ").trim();
      const label = statement.slice(0, 42) + (statement.length > 42 ? "…" : "");
      all.push({
        type: "insight",
        id: String(insight.id),
        label: label || `洞察 #${insight.id}`,
        description: `${kindLabel} · ${insight.createdAt.slice(0, 10)}`,
        meta: kindLabel,
        searchText: `${statement} ${kindLabel} ${insight.source}`.toLowerCase(),
      });
    }

    const counts = Object.fromEntries(
      AGENT_REFERENCE_TYPES.map((type) => [type, 0]),
    ) as Record<AgentReferenceType, number>;
    const matchedQuery = q
      ? all.filter((item) => item.searchText.includes(q))
      : all;
    for (const item of matchedQuery) {
      counts[item.type] += 1;
    }
    const filtered = (
      query.type
        ? matchedQuery.filter((item) => item.type === query.type)
        : matchedQuery
    )
      .slice(0, limit)
      .map(({ searchText: _s, ...item }) => item);

    return { items: filtered, counts };
  });

  const convParams = z.object({
    personaId: z.string().min(1),
    id: z.uuid(),
  });

  const startRunBody = z.object({
    content: z.string().max(100_000).optional(),
    images: z.array(z.string().max(12_000_000)).max(6).optional(),
    references: z.array(agentReferenceSchema).max(20).optional(),
    contentId: z.number().int().positive().optional(),
    regenerate: z.boolean().optional(),
  });

  app.get("/api/personas/:personaId/conversations/running", async (request) => {
    const { personaId } = z
      .object({ personaId: z.string().min(1) })
      .parse(request.params);
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    return { conversationIds: ctx.activeRuns.listRunningIds(personaId) };
  });

  app.post(
    "/api/personas/:personaId/conversations/:id/runs",
    async (request, reply) => {
      const { personaId, id } = convParams.parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      if (!ctx.config.demo && !ctx.agent.configured) {
        throw new HttpError(
          503,
          "Agent 未配置：请前往「系统与集成 → AI 与数据集成」选择供应商并填写 API Key",
        );
      }
      const parsed = startRunBody.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "请求参数无效", parsed.error.issues);
      }
      try {
        const started = ctx.activeRuns.startRun({
          personaId,
          conversationId: id,
          ...parsed.data,
        });
        return reply.code(202).send(started);
      } catch (error) {
        if (error instanceof ConversationRunConflictError) {
          throw new HttpError(409, error.message);
        }
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("不存在")) throw new HttpError(404, msg);
        throw new HttpError(400, msg);
      }
    },
  );

  app.get(
    "/api/personas/:personaId/conversations/:id/runs/active",
    async (request) => {
      const { personaId, id } = convParams.parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const run = ctx.activeRuns.getActive(id);
      if (!run || run.personaId !== personaId) return { run: null };
      return { run };
    },
  );

  app.post(
    "/api/personas/:personaId/conversations/:id/runs/cancel",
    async (request) => {
      const { personaId, id } = convParams.parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const existing = ctx.activeRuns.getActive(id);
      if (!existing || existing.personaId !== personaId) {
        return { cancelled: false, run: null };
      }
      const cancelled = ctx.activeRuns.cancel(id);
      return { cancelled: Boolean(cancelled), run: cancelled };
    },
  );

  app.get(
    "/api/personas/:personaId/conversations/:id/runs/stream",
    async (request, reply) => {
      const { personaId, id } = convParams.parse(request.params);
      if (!ctx.core.personas.get(personaId))
        notFound(`persona not found: ${personaId}`);
      const current = ctx.activeRuns.getActive(id);
      reply.hijack();
      const raw = reply.raw;
      const origin =
        typeof request.headers.origin === "string"
          ? request.headers.origin
          : "";
      const corsHeaders: Record<string, string> = {};
      if (origin && ctx.config.webOrigins.includes(origin)) {
        corsHeaders["access-control-allow-origin"] = origin;
        corsHeaders.vary = "Origin";
      }
      raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        ...corsHeaders,
      });
      const send = (event: string, data: unknown) => {
        if (raw.destroyed || raw.writableEnded) return;
        raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      if (!current || current.personaId !== personaId) {
        send("idle", { status: "idle" });
        raw.end();
        return;
      }
      send("snapshot", { type: "snapshot", run: current });
      if (current.status !== "running") {
        send(current.status, {
          type: current.status,
          run: current,
          ...(current.error ? { message: current.error } : {}),
        });
        raw.end();
        return;
      }
      const heartbeat = setInterval(() => {
        if (!raw.destroyed && !raw.writableEnded) raw.write(": ping\n\n");
      }, 15_000);
      const unsubscribe = ctx.activeRuns.subscribe(id, (evt) => {
        send(evt.type, evt);
        if (
          evt.type === "done" ||
          evt.type === "error" ||
          evt.type === "cancelled"
        ) {
          clearInterval(heartbeat);
          unsubscribe();
          if (!raw.writableEnded) raw.end();
        }
      });
      // 前端关闭/刷新仅退订监听，绝不取消后端正在执行的 Agent 任务！
      raw.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    },
  );

  app.post("/api/agent/chat", async (request, reply) => {
    const parsed = chatBody.safeParse(request.body);
    if (!parsed.success)
      throw new HttpError(400, "invalid chat request", parsed.error.issues);
    const { personaId, messages, contentId } = parsed.data;
    if (!ctx.core.personas.get(personaId))
      notFound(`persona not found: ${personaId}`);
    if (ctx.config.demo) {
      const persona = ctx.core.personas.get(personaId)!;
      const items = ctx.core.recommendations.list(personaId).slice(0, 3);
      const lastMsg = messages[messages.length - 1];
      const lastText = lastMsg?.content ?? "";
      const lastRefs = lastMsg?.references ?? [];
      const refNote = lastRefs.length
        ? `\n\n> 已识别本轮引用的 ${lastRefs.length} 项内容：${lastRefs.map((ref) => `\`${ref.label || ref.id}\``).join("、")}（连接真实模型后会自动附带完整正文与指标快照进行分析）。`
        : "";
      const chunks: string[] = [];
      const pushSse = (event: string, data: unknown) => {
        chunks.push(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      if (/新建画像|创建画像|建个画像|完善.*画像/.test(lastText)) {
        const text = `好的！我们来用 3 个轻松的问题把画像建好（当前为**演示模式**，配置真实 AI 模型后确认即可自动写入画像库）。先定一下你的**主要赛道方向**吧：`;
        pushSse("text", { type: "text", text });
        pushSse("card", {
          type: "card",
          card: {
            id: `demo-choice-${Date.now()}`,
            type: "choice",
            question: "你打算重点做哪个内容赛道？",
            hint: "可直接点选一个最接近的方向，或在下方输入自定义赛道。",
            mode: "single",
            allowCustom: true,
            customPlaceholder: "例如：独立开发出海 / 咖啡烘焙 / 职场 PPT",
            options: [
              { id: "ai", label: "AI 与效率工具", description: "测评、工作流教程、实战案例", recommended: true },
              { id: "tech", label: "编程 / 产品与科技", description: "项目复盘、踩坑经验、软硬件测评" },
              { id: "life", label: "生活方式 / 知识成长", description: "读书笔记、思维方法、日常记录" },
              { id: "biz", label: "商业 / 副业与自媒体", description: "变现拆解、增长复盘、行业观察" },
            ],
          },
        });
        pushSse("done", { type: "done", text });
      } else {
        const text = `这是「${persona.name}」的演示回答，内容来自本地样例数据（不会调用模型或产生费用）。${refNote}\n\n下方已为你附带**结构化内容卡片**与**交互选择卡片**预览：`;
        pushSse("text", { type: "text", text });
        const postItems = items
          .filter((item) => Boolean(item.post))
          .map((item) => ({
            kind: "post" as const,
            platform: item.post!.platform,
            postId: item.post!.postId,
            title: item.post!.title || item.post!.postId,
            authorName: item.post!.authorName,
            coverUrl: item.post!.coverUrl || undefined,
            url: item.post!.url || undefined,
            publishedAt: item.post!.publishedAt,
            metrics: item.post!.metrics,
            reason: item.reasons.map((r) => r.label).join("；") || undefined,
          }));
        if (postItems.length) {
          pushSse("card", {
            type: "card",
            card: {
              id: `demo-posts-${Date.now()}`,
              type: "collection",
              title: "样例推荐内容",
              subtitle: "1 张全宽 · 2 张双列 · 3–6 张自适应网格 · 超过 6 张自动折叠",
              layout: "auto",
              items: postItems,
            },
          });
        }
        pushSse("card", {
          type: "card",
          card: {
            id: `demo-next-${Date.now()}`,
            type: "choice",
            question: "接下来想先试哪项能力？",
            mode: "single",
            allowCustom: true,
            options: [
              { id: "persona", label: "对话式新建一个画像", value: "帮我通过对话新建一个创作画像" },
              { id: "notes", label: "查查我内容库里记过什么", value: "帮我查一下内容库里最近记了什么" },
              { id: "cal", label: "查看本月发布日历排期", value: "帮我看看本月的发布日历排期" },
            ],
          },
        });
        pushSse("done", { type: "done", text });
      }
      return reply
        .type("text/event-stream; charset=utf-8")
        .header("cache-control", "no-cache")
        .send(chunks.join(""));
    }
    if (!ctx.agent.configured) {
      throw new HttpError(
        503,
        "Agent 未配置：请前往「系统与集成 → AI 与数据集成」填写 Provider / Model / API Key（或在 .env 中设置）",
      );
    }

    reply.hijack();
    const raw = reply.raw;
    const origin =
      typeof request.headers.origin === "string"
        ? request.headers.origin
        : "";
    const corsHeaders: Record<string, string> = {};
    if (origin && ctx.config.webOrigins.includes(origin)) {
      corsHeaders["access-control-allow-origin"] = origin;
      corsHeaders.vary = "Origin";
    }
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      ...corsHeaders,
    });
    let errorSent = false;
    const send = (event: string, data: unknown) => {
      if (raw.destroyed || raw.writableEnded) return;
      if (event === "error") errorSent = true;
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const controller = new AbortController();
    raw.on("close", () => {
      if (!raw.writableEnded) controller.abort();
    });

    try {
      await ctx.agent.run({
        personaId,
        messages,
        contentId,
        signal: controller.signal,
        onEvent: (event) => send(event.type, event),
      });
    } catch (error) {
      if (!errorSent)
        send("error", {
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      raw.end();
    }
  });
}
