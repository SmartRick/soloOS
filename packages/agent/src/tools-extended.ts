import { randomUUID } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { CoreServices } from "@maitian/core";
import {
  AGENT_CARD_LAYOUTS,
  PLATFORMS,
  PUBLISH_PLATFORMS,
  beijingDay,
  ownAccountInputSchema,
  personaInputSchema,
  personaUpdateSchema,
  toPublishPlatform,
  type AgentCard,
  type AgentCardLayout,
  type AgentChoiceCard,
  type AgentCollectionCardItem,
  type AgentLinkAnalysisCard,
  type Platform,
  type PublishPlatform,
} from "@maitian/shared";

export interface AgentUiEmitter {
  card: (card: AgentCard) => void;
  meta: (
    event: "personas_changed" | "episodes_changed" | "library_changed",
    personaId?: string,
  ) => void;
  rememberLibraryHits?: (
    query: string,
    items: Array<Extract<AgentCollectionCardItem, { kind: "library" }>>,
  ) => void;
}

function text(value: unknown): {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
} {
  return {
    content: [
      {
        type: "text",
        text:
          typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
    details: {},
  };
}

function jsonSchema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: "object", properties, required, additionalProperties: false };
}

function stripMd(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~>#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFirstImage(raw: string): string | undefined {
  const match = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(raw);
  const url = match?.[1]?.trim();
  return url && (url.startsWith("/api/") || /^https?:\/\//i.test(url))
    ? url
    : undefined;
}

function makeSnippet(raw: string, terms: string[], maxLen = 180): string {
  const plain = stripMd(raw);
  if (!plain) return "";
  const lower = plain.toLowerCase();
  let hitIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (hitIdx < 0 || idx < hitIdx)) hitIdx = idx;
  }
  if (hitIdx < 0) {
    return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
  }
  const start = Math.max(0, hitIdx - 48);
  const end = Math.min(plain.length, start + maxLen);
  return `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
}

function buildEpisodeCardItem(
  services: CoreServices,
  episodeId: string,
  reason?: string,
): Extract<AgentCollectionCardItem, { kind: "episode" }> | null {
  const ep = services.publishRepo.getEpisode(episodeId);
  if (!ep) return null;
  const tasks = services.publishRepo.getTasks(ep.id);
  const latest = new Map<string, number>();
  for (const m of services.publishRepo.metricsForEpisode(ep.id, 300)) {
    if (!latest.has(m.platform) && m.views != null) latest.set(m.platform, m.views);
  }
  const totalViews = [...latest.values()].reduce((sum, v) => sum + v, 0);
  return {
    kind: "episode",
    id: ep.id,
    episode: ep.episode,
    name: ep.name,
    schedule: ep.schedule,
    totalViews,
    publishedCount: tasks.filter((t) => t.state === "published").length,
    awaitingCount: tasks.filter((t) => t.state === "awaiting_user").length,
    totalPlatforms: tasks.length,
    tasks: tasks.map((t) => ({
      platform: t.platform,
      state: t.state,
      url: t.url ?? null,
    })),
    ...(reason ? { reason: reason.slice(0, 280) } : {}),
  };
}

function buildPersonaCardItem(
  persona: ReturnType<CoreServices["personas"]["get"]>,
  action: "created" | "updated" | "preview",
): Extract<AgentCollectionCardItem, { kind: "persona" }> | null {
  if (!persona) return null;
  return {
    kind: "persona",
    id: persona.id,
    name: persona.name,
    vertical: persona.vertical,
    positioning: persona.positioning,
    audience: persona.audience,
    goal: persona.goal,
    tone: persona.tone,
    cadence: persona.cadence,
    targetFollowersMin: persona.targetFollowersMin ?? null,
    targetFollowersMax: persona.targetFollowersMax ?? null,
    formats: persona.formats.slice(0, 12),
    taboos: persona.taboos.slice(0, 12),
    keywords: persona.keywords
      .filter((k) => k.kind !== "exclude")
      .map((k) => k.keyword)
      .slice(0, 20),
    action,
  };
}

function computeOwnBaseline(services: CoreServices, platform?: string) {
  const norm = platform ? toPublishPlatform(platform) ?? platform : undefined;
  const allActive = services.publishRepo
    .accountVideos({ limit: 500 })
    .filter((row) => row.active);
  const rows = norm
    ? allActive.filter(
        (row) => row.platform === norm || row.platform.startsWith(`${norm}@`),
      )
    : allActive;
  const withViews = rows
    .filter((row) => typeof row.views === "number" && row.views >= 0)
    .map((row) => row.views as number)
    .sort((a, b) => a - b);
  const withLikes = rows
    .filter((row) => typeof row.likes === "number" && row.likes >= 0)
    .map((row) => row.likes as number);
  const avgViews = withViews.length
    ? Math.round(withViews.reduce((s, v) => s + v, 0) / withViews.length)
    : null;
  const medianViews = withViews.length
    ? withViews[Math.floor(withViews.length / 2)]!
    : null;
  const avgLikes = withLikes.length
    ? Math.round(withLikes.reduce((s, v) => s + v, 0) / withLikes.length)
    : null;
  const byPlatform: Record<
    string,
    { count: number; totalViews: number; avgViews: number | null }
  > = {};
  for (const row of allActive) {
    const key = row.platform;
    const entry = byPlatform[key] ?? { count: 0, totalViews: 0, avgViews: null };
    entry.count += 1;
    if (typeof row.views === "number") entry.totalViews += row.views;
    byPlatform[key] = entry;
  }
  for (const entry of Object.values(byPlatform)) {
    entry.avgViews = entry.count ? Math.round(entry.totalViews / entry.count) : null;
  }
  const topWorks = [...rows]
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1))
    .slice(0, 5)
    .map((row) => ({
      id: `${row.platform}:${row.id}`,
      platform: row.platform,
      title: row.title,
      views: row.views,
      likes: row.likes,
      publishedAt: row.publishedAt,
      url: row.url,
    }));
  return {
    scope: norm ?? "all",
    sampleCount: rows.length,
    totalSyncedCount: allActive.length,
    avgViews,
    medianViews,
    avgLikes,
    topWorks,
    byPlatform,
  };
}

function normalizeKeywords(
  include?: string[],
  exclude?: string[],
  existing?: Array<{ keyword: string; kind: "include" | "exclude" | "search"; weight: number }>,
) {
  const out: Array<{ keyword: string; kind: "include" | "exclude" | "search"; weight: number }> = [];
  const seen = new Set<string>();
  const push = (keyword: string, kind: "include" | "exclude" | "search", weight = 1) => {
    const trimmed = keyword.trim().slice(0, 40);
    if (!trimmed) return;
    const key = `${kind}:${trimmed}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ keyword: trimmed, kind, weight });
  };
  if (include !== undefined) {
    for (const k of include) push(k, "include", 1);
  } else if (existing) {
    for (const k of existing) if (k.kind !== "exclude") push(k.keyword, k.kind, k.weight);
  }
  if (exclude !== undefined) {
    for (const k of exclude) push(k, "exclude", 1);
  } else if (existing) {
    for (const k of existing) if (k.kind === "exclude") push(k.keyword, "exclude", k.weight);
  }
  return out.slice(0, 100);
}

function slugEpisodeId(name: string, episodeNum?: number | null): string {
  const dateTag = beijingDay().replace(/-/g, "");
  const clean = name
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
  const prefix = episodeNum != null ? `ep${String(episodeNum).padStart(2, "0")}` : `plan-${dateTag}`;
  return `${prefix}-${clean || randomUUID().slice(0, 6)}`;
}

function normalizeScheduleIso(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T18:00:00+08:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace(" ", "T")}:00+08:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace(" ", "T")}+08:00`;
  }
  const ts = Date.parse(trimmed);
  if (Number.isNaN(ts)) {
    throw new Error(
      `排期时间格式无效：${trimmed}，请使用 YYYY-MM-DD 或 ISO 时间（如 2026-12-10T18:00:00+08:00）`,
    );
  }
  return trimmed;
}

export function createExtendedAgentTools(
  services: CoreServices,
  emit?: AgentUiEmitter,
): AgentTool<any>[] {
  // ── 1. HITL 交互选择卡片 ──────────────────────────────────────────────────
  const uiAskChoices: AgentTool<any> = {
    name: "ui_ask_choices",
    label: "发起交互选择",
    description:
      "在对话中弹出一个可点击的交互选择卡片（人在回路 HITL），支持单选、多选与自定义输入。适用于：对话创建/完善画像提问、确认执行操作、选择选题方向、选择排期时间或下一步动作。调用后正文只需简短引导，不要重复手打相同选项列表，等待用户点击选择。",
    parameters: jsonSchema(
      {
        question: { type: "string", description: "清晰简短的问题标题" },
        hint: { type: "string", description: "可选补充说明（如为什么问这个）" },
        mode: {
          type: "string",
          enum: ["single", "multi"],
          description: "single 单选（默认）或 multi 多选",
        },
        allowCustom: {
          type: "boolean",
          description: "是否允许用户输入「其他/自定义内容」，默认 true",
        },
        customPlaceholder: { type: "string" },
        submitLabel: { type: "string", description: "多选确认按钮文案，默认「确认选择」" },
        options: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string", description: "选项主标题（简洁好点选）" },
              description: { type: "string", description: "可选一句解释" },
              badge: { type: "string", description: "可选短标签" },
              recommended: { type: "boolean", description: "是否标记为推荐" },
              value: { type: "string", description: "点击后发送给 Agent 的完整语义值（可选）" },
            },
            required: ["label"],
            additionalProperties: false,
          },
        },
      },
      ["question", "options"],
    ),
    execute: async (_id, params) => {
      const rawOptions = Array.isArray(params.options) ? params.options : [];
      const options = rawOptions.slice(0, 10).map((opt: any, index: number) => ({
        id: String(opt.id || `opt-${index + 1}`).slice(0, 80),
        label: String(opt.label || `选项 ${index + 1}`).trim().slice(0, 120),
        ...(opt.description
          ? { description: String(opt.description).trim().slice(0, 240) }
          : {}),
        ...(opt.badge ? { badge: String(opt.badge).trim().slice(0, 40) } : {}),
        ...(opt.recommended ? { recommended: true } : {}),
        ...(opt.value ? { value: String(opt.value).trim().slice(0, 400) } : {}),
      }));
      if (!options.length) throw new Error("至少需要 1 个选项");
      const card: AgentChoiceCard = {
        id: `choice-${randomUUID().slice(0, 8)}`,
        type: "choice",
        question: String(params.question).trim().slice(0, 300),
        ...(params.hint ? { hint: String(params.hint).trim().slice(0, 400) } : {}),
        mode: params.mode === "multi" ? "multi" : "single",
        allowCustom: params.allowCustom !== false,
        ...(params.customPlaceholder
          ? { customPlaceholder: String(params.customPlaceholder).slice(0, 120) }
          : {}),
        ...(params.submitLabel
          ? { submitLabel: String(params.submitLabel).slice(0, 40) }
          : {}),
        options,
      };
      emit?.card(card);
      return text({
        ok: true,
        cardId: card.id,
        renderedOptions: options.length,
        instruction:
          "交互选择卡已发送给前端（同一轮如调用多次 ui_ask_choices，前端会自动合并为一张多题卡片，待用户全部选完后统一提交）。请用 1–2 句话简洁收尾，勿重复罗列选项文本，等待用户选择。",
      });
    },
  };

  // ── 2. 富媒体实体卡片组 ───────────────────────────────────────────────────
  const uiPresentCards: AgentTool<any> = {
    name: "ui_present_cards",
    label: "展示内容卡片",
    description:
      "在回答下方渲染可点击的结构化卡片组（后端自动从本地库水合真实标题、封面、粉丝、播放量与跳转链接，杜绝编造）。适用于展示：搜索到的笔记（library）、推荐/分析的对标账号（benchmark）、情报/爆款作品（post）、自有历史作品（account_work）、发布期数/排期（episode）、画像概览（persona）、创作洞察（insight）。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        title: { type: "string", description: "卡片组标题，如「找到 3 篇相关笔记」" },
        subtitle: { type: "string", description: "可选副标题" },
        layout: {
          type: "string",
          enum: [...AGENT_CARD_LAYOUTS],
          description: "排版：auto（默认：1张全宽、2张双列、3+网格、>6折叠）、single、grid、list、compare、row",
        },
        items: {
          type: "array",
          minItems: 1,
          maxItems: 16,
          items: {
            type: "object",
            properties: {
              kind: {
                type: "string",
                enum: [
                  "library",
                  "benchmark",
                  "post",
                  "account_work",
                  "episode",
                  "persona",
                  "insight",
                ],
              },
              id: {
                type: "string",
                description:
                  "library/benchmark/insight 传数字 ID 字符串；post/account_work 传 platform:id；episode/persona 传字符串 id",
              },
              reason: { type: "string", description: "可选推荐理由、匹配说明或点评" },
              snippet: { type: "string", description: "可选命中摘要（常用于 library）" },
              badge: { type: "string", description: "可选高亮徽章（如「低粉爆款」）" },
            },
            required: ["kind", "id"],
            additionalProperties: false,
          },
        },
      },
      ["personaId", "items"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      const folders = new Map(
        services.library.listFolders(personaId).map((f) => [f.id, f.name]),
      );
      const benchmarks = services.benchmarks.list(personaId);
      const hydrated: AgentCollectionCardItem[] = [];
      const missing: string[] = [];

      for (const spec of (params.items as Array<any>).slice(0, 16)) {
        const kind = String(spec.kind);
        const rawId = String(spec.id).trim();
        const reason =
          typeof spec.reason === "string" && spec.reason.trim()
            ? spec.reason.trim().slice(0, 280)
            : undefined;
        if (kind === "library") {
          const item = services.library.get(Number(rawId));
          if (!item || item.personaId !== personaId) {
            missing.push(`library:${rawId}`);
            continue;
          }
          const sourcePost = item.postId
            ? services.posts.get(item.platform as Platform, item.postId)
            : null;
          const coverUrl =
            sourcePost?.coverUrl ||
            extractFirstImage(item.body) ||
            extractFirstImage(item.notes);
          const snippet =
            typeof spec.snippet === "string" && spec.snippet.trim()
              ? spec.snippet.trim().slice(0, 400)
              : stripMd(item.body || item.notes).slice(0, 160);
          hydrated.push({
            kind: "library",
            id: item.id,
            title: item.title || `内容 ${item.id}`,
            status: item.status,
            revision: item.revision,
            folderName: item.folderId ? folders.get(item.folderId) : undefined,
            angle: item.angle || undefined,
            snippet: snippet || undefined,
            coverUrl,
            episodeId: item.episodeId ?? null,
            updatedAt: item.updatedAt,
            reason,
          });
        } else if (kind === "benchmark") {
          const bm = benchmarks.find((b) => String(b.id) === rawId);
          if (!bm) {
            missing.push(`benchmark:${rawId}`);
            continue;
          }
          hydrated.push({
            kind: "benchmark",
            id: bm.id,
            platform: bm.platform,
            name: bm.name,
            followers: bm.followers ?? bm.authorFollowers ?? null,
            tier: bm.tier || bm.authorTier,
            postCount: bm.postCount,
            avatarUrl: bm.authorAvatar || undefined,
            url: bm.url || undefined,
            tags: bm.tags.slice(0, 8),
            note: bm.note ? bm.note.slice(0, 200) : undefined,
            active: bm.active,
            reason,
          });
        } else if (kind === "post") {
          const sep = rawId.indexOf(":");
          const platform = sep > 0 ? rawId.slice(0, sep) : "";
          const postId = sep > 0 ? rawId.slice(sep + 1) : rawId;
          const post = services.posts.get(platform as Platform, postId);
          if (!post) {
            missing.push(`post:${rawId}`);
            continue;
          }
          hydrated.push({
            kind: "post",
            platform: post.platform,
            postId: post.postId,
            title: post.title || post.postId,
            authorName: post.authorName || undefined,
            coverUrl: post.coverUrl || undefined,
            url: post.url || undefined,
            publishedAt: post.publishedAt,
            metrics: post.metrics,
            badge:
              typeof spec.badge === "string" && spec.badge.trim()
                ? spec.badge.trim().slice(0, 40)
                : undefined,
            reason,
          });
        } else if (kind === "account_work") {
          const sep = rawId.indexOf(":");
          const platform = sep > 0 ? rawId.slice(0, sep) : "";
          const videoId = sep > 0 ? rawId.slice(sep + 1) : rawId;
          const work = services.publishRepo
            .accountVideos({ platform: platform || undefined, limit: 500 })
            .find((w) => w.id === videoId && (!platform || w.platform === platform));
          if (!work) {
            missing.push(`account_work:${rawId}`);
            continue;
          }
          hydrated.push({
            kind: "account_work",
            platform: work.platform,
            videoId: work.id,
            title: work.title || work.id,
            url: work.url || undefined,
            publishedAt: work.publishedAt,
            metrics: {
              views: work.views,
              likes: work.likes,
              comments: work.comments,
              favorites: work.favorites,
              shares: work.shares,
            },
            reason,
          });
        } else if (kind === "episode") {
          const cardItem = buildEpisodeCardItem(services, rawId, reason);
          if (!cardItem) {
            missing.push(`episode:${rawId}`);
            continue;
          }
          hydrated.push(cardItem);
        } else if (kind === "persona") {
          const cardItem = buildPersonaCardItem(
            services.personas.get(rawId),
            "preview",
          );
          if (!cardItem) {
            missing.push(`persona:${rawId}`);
            continue;
          }
          hydrated.push(cardItem);
        } else if (kind === "insight") {
          const ins = services.insights.get(Number(rawId));
          if (!ins || ins.personaId !== personaId) {
            missing.push(`insight:${rawId}`);
            continue;
          }
          hydrated.push({
            kind: "insight",
            id: ins.id,
            insightKind: ins.kind,
            statement: ins.statement.slice(0, 600),
            confidence: ins.confidence,
            source: ins.source,
            createdAt: ins.createdAt,
          });
        }
      }

      if (hydrated.length) {
        const layout: AgentCardLayout = (
          AGENT_CARD_LAYOUTS as readonly string[]
        ).includes(params.layout)
          ? (params.layout as AgentCardLayout)
          : "auto";
        emit?.card({
          id: `col-${randomUUID().slice(0, 8)}`,
          type: "collection",
          ...(params.title ? { title: String(params.title).slice(0, 120) } : {}),
          ...(params.subtitle
            ? { subtitle: String(params.subtitle).slice(0, 240) }
            : {}),
          layout,
          items: hydrated,
        });
      }

      return text({
        ok: true,
        rendered: hydrated.length,
        missing,
      });
    },
  };

  // ── 3. 视频/图文链接深度拆解卡 ────────────────────────────────────────────
  const uiPresentLinkAnalysis: AgentTool<any> = {
    name: "ui_present_link_analysis",
    label: "展示链接拆解卡片",
    description:
      "当用户丢入一条视频/图文链接让你分析时，先用 content_get 抓取真实数据并用 own_baseline_summary 查我方基线，再调用本工具渲染一张结构化深度拆解卡（含数据指标、开篇钩子、为什么火、文案结构、可复刻点、与我方历史作品对比及一键入库/加对标按钮）。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string", enum: [...PLATFORMS] },
        postId: { type: "string", description: "已抓取到本地库的 postId（优先提供以自动水合真实指标与封面）" },
        url: { type: "string" },
        title: { type: "string" },
        authorName: { type: "string" },
        hook: { type: "string", description: "开头 3 秒 / 标题核心钩子拆解" },
        whyViral: {
          type: "array",
          items: { type: "string" },
          description: "2–5 条爆款/数据好的核心原因（带数字证据）",
        },
        structure: {
          type: "array",
          items: { type: "string" },
          description: "文案/视频结构分段拆解（可选）",
        },
        takeaways: {
          type: "array",
          items: { type: "string" },
          description: "2–5 条我方可借鉴复刻的具体动作",
        },
        comparisonSummary: {
          type: "string",
          description: "对比我方历史作品/画像定位的结论",
        },
      },
      ["personaId", "platform", "url", "whyViral", "takeaways"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      const platform = String(params.platform) as Platform;
      const postId = typeof params.postId === "string" ? params.postId.trim() : "";
      const post = postId ? services.posts.get(platform, postId) : null;
      const author = post
        ? services.repositories.authors.get(platform, post.authorId)
        : null;
      const inLib = post
        ? services.library.findBySource(personaId, platform, post.postId)
        : null;
      const analysis = post
        ? services.analyses.get(platform, post.postId)
        : null;
      const baseline = computeOwnBaseline(services, platform);
      const fallbackBaseline =
        baseline.sampleCount > 0 ? baseline : computeOwnBaseline(services);

      const card: AgentLinkAnalysisCard = {
        id: `link-${randomUUID().slice(0, 8)}`,
        type: "link_analysis",
        platform,
        postId: post?.postId || postId || undefined,
        url: post?.url || String(params.url).slice(0, 1000),
        title: (post?.title || String(params.title || "链接作品拆解")).slice(0, 240),
        authorName: (
          post?.authorName ||
          author?.name ||
          String(params.authorName || "未知作者")
        ).slice(0, 120),
        authorFollowers: author?.followers ?? null,
        coverUrl: post?.coverUrl || undefined,
        publishedAt: post?.publishedAt ?? null,
        metrics: post?.metrics,
        hook:
          typeof params.hook === "string" && params.hook.trim()
            ? params.hook.trim().slice(0, 500)
            : undefined,
        whyViral: (Array.isArray(params.whyViral) ? params.whyViral : [])
          .map((s: unknown) => String(s).trim().slice(0, 240))
          .filter(Boolean)
          .slice(0, 8),
        structure: Array.isArray(params.structure)
          ? params.structure
              .map((s: unknown) => String(s).trim().slice(0, 240))
              .filter(Boolean)
              .slice(0, 10)
          : undefined,
        takeaways: (Array.isArray(params.takeaways) ? params.takeaways : [])
          .map((s: unknown) => String(s).trim().slice(0, 240))
          .filter(Boolean)
          .slice(0, 8),
        comparison:
          params.comparisonSummary || fallbackBaseline.sampleCount > 0
            ? {
                ownSampleCount: fallbackBaseline.sampleCount,
                ownAvgViews: fallbackBaseline.avgViews,
                ownTopTitle: fallbackBaseline.topWorks[0]?.title,
                summary:
                  typeof params.comparisonSummary === "string" &&
                  params.comparisonSummary.trim()
                    ? params.comparisonSummary.trim().slice(0, 500)
                    : `已同步 ${fallbackBaseline.sampleCount} 条自有历史作品，均播 ${fallbackBaseline.avgViews ?? "–"}。`,
              }
            : undefined,
        hasTranscript: Boolean(analysis?.transcript),
        inLibraryItemId: inLib?.id ?? null,
      };
      emit?.card(card);
      return text({ ok: true, cardId: card.id, hydratedFromPost: Boolean(post) });
    },
  };

  // ── 4. 创作画像创建 / 编辑 ────────────────────────────────────────────────
  const personaCreate: AgentTool<any> = {
    name: "persona_create",
    label: "新建创作画像",
    description:
      "在和用户确认画像核心信息后，创建一个新的创作画像，自动刷新侧边栏画像列表并输出可一键切换的画像卡片。",
    parameters: jsonSchema(
      {
        name: { type: "string", description: "画像名称（1–40字）" },
        vertical: { type: "string", description: "赛道/领域" },
        positioning: { type: "string", description: "一句话定位" },
        audience: { type: "string", description: "目标受众" },
        goal: { type: "string", description: "做这个号的目标" },
        motivation: { type: "string", description: "创作动机（可选）" },
        tone: { type: "string", description: "文风与表达调性" },
        cadence: { type: "string", description: "更新节奏，如 每周 2 更" },
        formats: { type: "array", items: { type: "string" }, description: "内容形式，如 口播、录屏教程、图文" },
        taboos: { type: "array", items: { type: "string" }, description: "避坑红线/禁区" },
        targetFollowersMin: { type: ["number", "null"] },
        targetFollowersMax: { type: ["number", "null"] },
        keywords: { type: "array", items: { type: "string" }, description: "关注的核心关键词" },
        excludeKeywords: { type: "array", items: { type: "string" }, description: "排除的无关词" },
      },
      ["name"],
    ),
    execute: async (_id, params) => {
      const parsed = personaInputSchema.parse({
        name: params.name,
        vertical: params.vertical ?? "",
        positioning: params.positioning ?? "",
        audience: params.audience ?? "",
        goal: params.goal ?? "",
        motivation: params.motivation ?? "",
        tone: params.tone ?? "",
        cadence: params.cadence ?? "",
        formats: Array.isArray(params.formats) ? params.formats : [],
        taboos: Array.isArray(params.taboos) ? params.taboos : [],
        targetFollowersMin:
          params.targetFollowersMin === undefined ? null : params.targetFollowersMin,
        targetFollowersMax:
          params.targetFollowersMax === undefined ? null : params.targetFollowersMax,
        keywords: normalizeKeywords(params.keywords, params.excludeKeywords),
      });
      const created = services.personas.create(parsed);
      emit?.meta("personas_changed", created.id);
      const cardItem = buildPersonaCardItem(created, "created");
      if (cardItem) {
        emit?.card({
          id: `persona-${created.id}`,
          type: "collection",
          title: "已创建新创作画像",
          layout: "single",
          items: [cardItem],
        });
      }
      return text({
        ok: true,
        persona: created,
        message: `已创建画像「${created.name}」（id: ${created.id}），用户可点击卡片直接切换。`,
      });
    },
  };

  const personaUpdate: AgentTool<any> = {
    name: "persona_update",
    label: "更新创作画像",
    description:
      "局部更新已有创作画像的字段（只传要修改的字段，未传字段自动保留）。适合通过对话帮用户补全或调整定位、受众、文风、关键词、粉丝区间与红线。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        name: { type: "string" },
        vertical: { type: "string" },
        positioning: { type: "string" },
        audience: { type: "string" },
        goal: { type: "string" },
        motivation: { type: "string" },
        tone: { type: "string" },
        cadence: { type: "string" },
        formats: { type: "array", items: { type: "string" } },
        taboos: { type: "array", items: { type: "string" } },
        targetFollowersMin: { type: ["number", "null"] },
        targetFollowersMax: { type: ["number", "null"] },
        keywords: { type: "array", items: { type: "string" }, description: "替换核心关注词（不传则保留原值）" },
        excludeKeywords: { type: "array", items: { type: "string" }, description: "替换排除词（不传则保留原值）" },
      },
      ["personaId"],
    ),
    execute: async (_id, params) => {
      const existing = services.personas.get(String(params.personaId));
      if (!existing) throw new Error(`画像不存在：${params.personaId}`);
      const patchRaw: Record<string, unknown> = {};
      for (const key of [
        "name",
        "vertical",
        "positioning",
        "audience",
        "goal",
        "motivation",
        "tone",
        "cadence",
        "formats",
        "taboos",
        "targetFollowersMin",
        "targetFollowersMax",
      ]) {
        if (params[key] !== undefined) patchRaw[key] = params[key];
      }
      if (params.keywords !== undefined || params.excludeKeywords !== undefined) {
        patchRaw.keywords = normalizeKeywords(
          params.keywords,
          params.excludeKeywords,
          existing.keywords,
        );
      }
      const patch = personaUpdateSchema.parse(patchRaw);
      const updated = services.personas.update(existing.id, patch);
      emit?.meta("personas_changed", updated.id);
      const cardItem = buildPersonaCardItem(updated, "updated");
      if (cardItem) {
        emit?.card({
          id: `persona-upd-${updated.id}-${randomUUID().slice(0, 4)}`,
          type: "collection",
          title: "画像信息已更新",
          layout: "single",
          items: [cardItem],
        });
      }
      return text({ ok: true, persona: updated });
    },
  };

  // ── 5. 自有账号关联与更新 ─────────────────────────────────────────────────
  const accountAdd: AgentTool<any> = {
    name: "account_add",
    label: "关联自有平台账号",
    description: "将用户的一个自有平台账号登记关联到指定创作画像。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        platform: { type: "string", enum: [...PLATFORMS] },
        displayName: { type: "string", description: "账号昵称/备注名" },
        uid: { type: "string", description: "可选平台 UID" },
        enabled: { type: "boolean" },
      },
      ["personaId", "platform", "displayName"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      if (!services.personas.get(personaId))
        throw new Error(`画像不存在：${personaId}`);
      const input = ownAccountInputSchema.parse({
        platform: params.platform,
        displayName: params.displayName,
        uid: params.uid ?? "",
        enabled: params.enabled !== false,
      });
      const created = services.accounts.add(personaId, input);
      return text({ ok: true, account: created });
    },
  };

  const accountUpdate: AgentTool<any> = {
    name: "account_update",
    label: "更新自有平台账号",
    description: "修改当前画像已关联的某个自有平台账号名称、UID 或启用状态。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        accountId: { type: "string" },
        displayName: { type: "string" },
        uid: { type: "string" },
        enabled: { type: "boolean" },
      },
      ["personaId", "accountId"],
    ),
    execute: async (_id, params) => {
      const existing = services.repositories.accounts.get(String(params.accountId));
      if (!existing || existing.personaId !== String(params.personaId)) {
        throw new Error(`自有账号不存在或不属于当前画像：${params.accountId}`);
      }
      const updated = services.repositories.accounts.update(existing.id, {
        ...(params.displayName !== undefined
          ? { displayName: String(params.displayName).trim().slice(0, 80) }
          : {}),
        ...(params.uid !== undefined
          ? { uid: String(params.uid).trim().slice(0, 120) }
          : {}),
        ...(params.enabled !== undefined ? { enabled: Boolean(params.enabled) } : {}),
      });
      return text({ ok: true, account: updated });
    },
  };

  // ── 6. 内容库全文检索 & 安全归档 ──────────────────────────────────────────
  const librarySearch: AgentTool<any> = {
    name: "library_search",
    label: "全文检索内容库笔记",
    description:
      "跨标题、切入角度、正文 body、来源备注 notes 和文件夹名全文检索内容库条目，按相关度排序并返回带上下文的命中片段。用户问「我哪篇笔记记了什么」「之前有没有记过 XX」时优先调用本工具。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        query: { type: "string", description: "搜索关键词（支持空格分隔多词）" },
        status: {
          type: "string",
          enum: ["saved", "scripting", "used", "archived"],
          description: "可选阶段过滤",
        },
        includeArchived: { type: "boolean", description: "默认 false" },
        limit: { type: "number", description: "默认 10，最大 30" },
      },
      ["personaId", "query"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      const rawQuery = String(params.query ?? "").trim();
      const terms = rawQuery
        .toLowerCase()
        .split(/[\s,，、]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const limit = Math.min(Math.max(Number(params.limit ?? 10), 1), 30);
      const folders = new Map(
        services.library.listFolders(personaId).map((f) => [f.id, f.name]),
      );
      const all = services.library.list(personaId).filter((item) => {
        if (params.status) return item.status === params.status;
        if (params.includeArchived) return true;
        return item.status !== "archived";
      });

      const scored = all
        .map((item) => {
          const folderName = item.folderId ? (folders.get(item.folderId) ?? "") : "";
          const titleL = item.title.toLowerCase();
          const angleL = item.angle.toLowerCase();
          const bodyL = stripMd(item.body).toLowerCase();
          const notesL = stripMd(item.notes).toLowerCase();
          const folderL = folderName.toLowerCase();
          let score = 0;
          const matchedIn = new Set<string>();
          if (!terms.length) {
            score = 1;
          } else {
            if (titleL.includes(rawQuery.toLowerCase())) score += 8;
            if (bodyL.includes(rawQuery.toLowerCase())) score += 5;
            if (notesL.includes(rawQuery.toLowerCase())) score += 4;
            for (const term of terms) {
              if (titleL.includes(term)) {
                score += 6;
                matchedIn.add("标题");
              }
              if (angleL.includes(term)) {
                score += 4;
                matchedIn.add("角度");
              }
              if (bodyL.includes(term)) {
                score += 3;
                matchedIn.add("正文");
              }
              if (notesL.includes(term)) {
                score += 2;
                matchedIn.add("备注");
              }
              if (folderL.includes(term)) {
                score += 2;
                matchedIn.add("文件夹");
              }
            }
          }
          const primaryText = matchedIn.has("正文")
            ? item.body
            : matchedIn.has("备注")
              ? item.notes
              : item.body || item.notes || item.angle;
          return {
            item,
            folderName,
            score,
            matchedIn: [...matchedIn],
            snippet: makeSnippet(primaryText, terms),
          };
        })
        .filter((row) => row.score > 0)
        .sort(
          (a, b) =>
            b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt),
        );

      const top = scored.slice(0, limit);
      if (top.length && emit?.rememberLibraryHits) {
        emit.rememberLibraryHits(
          rawQuery,
          top.map(({ item, folderName, matchedIn, snippet }) => {
            const sourcePost = item.postId
              ? services.posts.get(item.platform as Platform, item.postId)
              : null;
            return {
              kind: "library" as const,
              id: item.id,
              title: item.title || `内容 ${item.id}`,
              status: item.status,
              revision: item.revision,
              folderName: folderName || undefined,
              angle: item.angle || undefined,
              snippet: snippet || undefined,
              coverUrl:
                sourcePost?.coverUrl ||
                extractFirstImage(item.body) ||
                extractFirstImage(item.notes),
              episodeId: item.episodeId ?? null,
              updatedAt: item.updatedAt,
              reason: matchedIn.length
                ? `命中：${matchedIn.join(" / ")}`
                : undefined,
            };
          }),
        );
      }

      return text({
        query: rawQuery,
        totalMatched: scored.length,
        items: top.map(({ item, folderName, matchedIn, snippet, score }) => ({
          id: item.id,
          title: item.title,
          status: item.status,
          revision: item.revision,
          folderName: folderName || null,
          angle: item.angle,
          matchedIn,
          snippet,
          score,
          episodeId: item.episodeId ?? null,
          updatedAt: item.updatedAt,
        })),
      });
    },
  };

  const libraryArchive: AgentTool<any> = {
    name: "library_archive",
    label: "归档内容库条目",
    description: "将内容库条目安全移入「已归档」状态（不物理删除，可随时恢复）。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        itemId: { type: "number" },
      },
      ["personaId", "itemId"],
    ),
    execute: async (_id, params) => {
      const existing = services.library.get(Number(params.itemId));
      if (!existing || existing.personaId !== String(params.personaId)) {
        throw new Error(`内容不存在或不属于当前画像：${params.itemId}`);
      }
      const updated = services.library.update(
        existing.id,
        { status: "archived" },
        { source: "agent" },
      );
      emit?.meta("library_changed", existing.personaId);
      return text({ ok: true, item: updated });
    },
  };

  // ── 7. 对标与洞察管理 ─────────────────────────────────────────────────────
  const benchmarkUpdate: AgentTool<any> = {
    name: "benchmark_update",
    label: "更新对标账号",
    description: "修改对标账号的标签、备注或暂停/恢复采集状态。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        benchmarkId: { type: "number" },
        name: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        note: { type: "string" },
        active: { type: "boolean", description: "true 启用，false 暂停" },
      },
      ["personaId", "benchmarkId"],
    ),
    execute: async (_id, params) => {
      const bm = services.benchmarks
        .list(String(params.personaId))
        .find((item) => item.id === Number(params.benchmarkId));
      if (!bm) throw new Error(`对标账号不存在或不属于当前画像：${params.benchmarkId}`);
      const updated = services.repositories.benchmarks.update(bm.id, {
        ...(params.name !== undefined ? { name: String(params.name).trim() } : {}),
        ...(Array.isArray(params.tags)
          ? { tags: params.tags.map((t: unknown) => String(t).trim()).filter(Boolean) }
          : {}),
        ...(params.note !== undefined ? { note: String(params.note).trim() } : {}),
        ...(params.active !== undefined ? { active: Boolean(params.active) } : {}),
      });
      return text({ ok: true, benchmark: updated });
    },
  };

  const insightUpdate: AgentTool<any> = {
    name: "insight_update",
    label: "更新创作洞察",
    description: "修改当前画像的一条创作洞察内容、分类或置信度。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        insightId: { type: "number" },
        kind: { type: "string" },
        statement: { type: "string" },
        confidence: { type: ["number", "null"] },
      },
      ["personaId", "insightId"],
    ),
    execute: async (_id, params) => {
      const existing = services.insights.get(Number(params.insightId));
      if (!existing || existing.personaId !== String(params.personaId)) {
        throw new Error(`洞察不存在或不属于当前画像：${params.insightId}`);
      }
      const updated = services.insights.update(existing.id, {
        ...(params.kind !== undefined ? { kind: String(params.kind).trim() } : {}),
        ...(params.statement !== undefined
          ? { statement: String(params.statement).trim() }
          : {}),
        ...(params.confidence !== undefined
          ? {
              confidence:
                params.confidence === null ? null : Number(params.confidence),
            }
          : {}),
      });
      return text({ ok: true, insight: updated });
    },
  };

  const insightDelete: AgentTool<any> = {
    name: "insight_delete",
    label: "删除创作洞察",
    description: "删除当前画像的一条过时创作洞察。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        insightId: { type: "number" },
      },
      ["personaId", "insightId"],
    ),
    execute: async (_id, params) => {
      const existing = services.insights.get(Number(params.insightId));
      if (!existing || existing.personaId !== String(params.personaId)) {
        throw new Error(`洞察不存在或不属于当前画像：${params.insightId}`);
      }
      services.insights.delete(existing.id);
      return text({ ok: true, deletedId: existing.id });
    },
  };

  // ── 8. 日历排期查看与规划（仅写本地计划，绝不触发真实发布） ──────────────
  const calendarList: AgentTool<any> = {
    name: "calendar_list",
    label: "查看发布日历排期",
    description:
      "只读查看某个月份或日期区间内的发布日历排期、每期各平台状态及未排期草稿，方便发现空档与安排新排期。",
    parameters: jsonSchema({
      month: { type: "string", description: "可选 YYYY-MM（默认当前月）" },
      from: { type: "string", description: "可选起始日期 YYYY-MM-DD" },
      to: { type: "string", description: "可选结束日期 YYYY-MM-DD" },
      includeUnscheduled: { type: "boolean", description: "是否附带未定日期的计划期数，默认 true" },
    }),
    execute: async (_id, params) => {
      const today = beijingDay();
      const month =
        typeof params.month === "string" && /^\d{4}-\d{2}$/.test(params.month.trim())
          ? params.month.trim()
          : today.slice(0, 7);
      const from =
        typeof params.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.from.trim())
          ? params.from.trim()
          : `${month}-01`;
      const to =
        typeof params.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.to.trim())
          ? params.to.trim()
          : `${month}-31`;

      const episodes = services.publishRepo.episodes();
      const scheduled: Array<Record<string, unknown>> = [];
      const unscheduled: Array<Record<string, unknown>> = [];
      const byDay: Record<string, number> = {};

      for (const ep of episodes) {
        const tasks = services.publishRepo.getTasks(ep.id);
        const summary = {
          id: ep.id,
          episode: ep.episode,
          name: ep.name,
          schedule: ep.schedule,
          day: ep.schedule ? ep.schedule.slice(0, 10) : null,
          libraryItemId: ep.libraryItemId,
          publishedCount: tasks.filter((t) => t.state === "published").length,
          awaitingCount: tasks.filter((t) => t.state === "awaiting_user").length,
          plannedCount: tasks.filter((t) => t.state === "planned").length,
          platforms: tasks.map((t) => ({ platform: t.platform, state: t.state })),
        };
        if (!ep.schedule) {
          if (params.includeUnscheduled !== false) unscheduled.push(summary);
          continue;
        }
        const day = ep.schedule.slice(0, 10);
        if (day >= from && day <= to) {
          scheduled.push(summary);
          byDay[day] = (byDay[day] ?? 0) + 1;
        }
      }
      scheduled.sort((a, b) =>
        String(a.schedule ?? "").localeCompare(String(b.schedule ?? "")),
      );
      return text({
        today,
        range: { from, to },
        scheduledCount: scheduled.length,
        busyDays: byDay,
        scheduled,
        unscheduled: unscheduled.slice(0, 20),
      });
    },
  };

  const scheduleCreate: AgentTool<any> = {
    name: "schedule_create",
    label: "新建发布排期计划",
    description:
      "在发布日历中新建一期「计划中（planned）」的发布排期，可选关联内容库稿件 libraryItemId。仅登记本地排期与草稿快照，绝不触发浏览器上传或自动发布。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        name: { type: "string", description: "期数标题/名称" },
        schedule: {
          type: "string",
          description: "排期时间，支持 YYYY-MM-DD（默认当日 18:00+08:00）或 YYYY-MM-DD HH:mm 或 ISO 时间",
        },
        episode: { type: ["number", "null"], description: "可选期数号（如 16）" },
        platforms: {
          type: "array",
          items: { type: "string" },
          description: "目标发布平台，如 ['bilibili','douyin','xhs','channels']",
        },
        libraryItemId: { type: "number", description: "可选关联的内容库条目 ID" },
        note: { type: "string", description: "可选排期备注" },
      },
      ["personaId", "name"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      const name = String(params.name).trim();
      if (!name) throw new Error("排期标题不能为空");
      const schedule = normalizeScheduleIso(params.schedule);
      const episodeNum =
        params.episode == null ? null : Math.trunc(Number(params.episode));
      if (episodeNum !== null && (!Number.isFinite(episodeNum) || episodeNum < 0)) {
        throw new Error("期数号必须是非负整数");
      }

      let linkedItem = null;
      if (params.libraryItemId != null) {
        linkedItem = services.library.get(Number(params.libraryItemId));
        if (!linkedItem || linkedItem.personaId !== personaId) {
          throw new Error(`内容库条目不存在或不属于当前画像：${params.libraryItemId}`);
        }
        if (linkedItem.episodeId) {
          const existingEp = services.publishRepo.getEpisode(linkedItem.episodeId);
          if (existingEp) {
            throw new Error(
              `该稿件已关联发布期数「${existingEp.name}」（${existingEp.id}），请改用 schedule_update 调整排期`,
            );
          }
        }
      }

      const rawPlatforms = Array.isArray(params.platforms)
        ? params.platforms
        : linkedItem?.targetPlatforms?.length
          ? linkedItem.targetPlatforms
          : ["bilibili", "douyin", "xhs", "channels"];
      const normalizedPlatforms: PublishPlatform[] = [];
      for (const raw of rawPlatforms) {
        const mapped = toPublishPlatform(String(raw));
        if (mapped && !normalizedPlatforms.includes(mapped)) {
          normalizedPlatforms.push(mapped);
        }
      }
      const platforms: PublishPlatform[] = normalizedPlatforms.length
        ? normalizedPlatforms
        : ["bilibili", "douyin", "xhs", "channels"];

      let id = slugEpisodeId(name, episodeNum);
      if (services.publishRepo.getEpisode(id)) {
        id = `${id}-${randomUUID().slice(0, 4)}`;
      }

      const ep = services.publishRepo.upsertEpisode({
        id,
        episode: episodeNum,
        name,
        dir: "",
        schedule,
        libraryItemId: linkedItem?.id ?? null,
      });

      const snapshotPlatforms = Object.fromEntries(
        platforms.map((p) => [
          p,
          {
            title: name,
            ...(linkedItem?.body ? { body: stripMd(linkedItem.body).slice(0, 1000) } : {}),
          },
        ]),
      );
      services.publishRepo.saveSnapshot(
        ep.id,
        {
          version: 1,
          id: ep.id,
          episode: episodeNum,
          name,
          schedule,
          platforms: snapshotPlatforms,
        },
        true,
      );
      for (const p of platforms) {
        services.publishRepo.setTask(
          ep.id,
          p,
          "planned",
          typeof params.note === "string" && params.note.trim()
            ? params.note.trim().slice(0, 80)
            : "由 AI 助手创建排期",
        );
      }
      services.publishRepo.log(
        ep.id,
        "",
        "plan",
        `由 AI 助手新建排期${schedule ? `（${schedule}）` : ""}`,
      );
      if (linkedItem) {
        services.library.update(
          linkedItem.id,
          { episodeId: ep.id, targetPlatforms: platforms },
          { source: "agent-schedule" },
        );
      }
      emit?.meta("episodes_changed", personaId);
      const cardItem = buildEpisodeCardItem(
        services,
        ep.id,
        "已加入发布日历（仅计划中，不会自动发布）",
      );
      if (cardItem) {
        emit?.card({
          id: `ep-new-${ep.id}`,
          type: "collection",
          title: "已新建发布排期",
          layout: "single",
          items: [cardItem],
        });
      }
      return text({
        ok: true,
        episode: ep,
        platforms,
        message: `已在日历新建排期「${ep.name}」（状态：计划中，不会自动执行上传或发布）。`,
      });
    },
  };

  const scheduleUpdate: AgentTool<any> = {
    name: "schedule_update",
    label: "调整发布排期",
    description:
      "修改已有发布期数的排期时间、名称、期数号，或补充新的待发布平台（仅限本地计划，不修改已发布任务、不触发浏览器操作）。",
    parameters: jsonSchema(
      {
        episodeId: { type: "string" },
        name: { type: "string" },
        episode: { type: ["number", "null"] },
        schedule: { type: ["string", "null"], description: "新排期时间；传 null 清空日期" },
        addPlatforms: {
          type: "array",
          items: { type: "string", enum: [...PUBLISH_PLATFORMS] },
          description: "可选追加新的 planned 平台",
        },
      },
      ["episodeId"],
    ),
    execute: async (_id, params) => {
      const existing = services.publishRepo.getEpisode(String(params.episodeId));
      if (!existing) throw new Error(`发布期数不存在：${params.episodeId}`);
      const nextSchedule =
        params.schedule === undefined
          ? existing.schedule
          : params.schedule === null
            ? null
            : normalizeScheduleIso(params.schedule);
      const nextEpNum =
        params.episode === undefined
          ? existing.episode
          : params.episode === null
            ? null
            : Math.trunc(Number(params.episode));
      const updated = services.publishRepo.upsertEpisode({
        id: existing.id,
        episode: nextEpNum,
        name:
          typeof params.name === "string" && params.name.trim()
            ? params.name.trim()
            : existing.name,
        dir: existing.dir,
        schedule: nextSchedule,
        libraryItemId: existing.libraryItemId,
      });
      if (Array.isArray(params.addPlatforms)) {
        const current = new Set(
          services.publishRepo.getTasks(existing.id).map((t) => t.platform),
        );
        for (const raw of params.addPlatforms) {
          const mapped = toPublishPlatform(String(raw));
          if (mapped && !current.has(mapped)) {
            services.publishRepo.setTask(existing.id, mapped, "planned", "由 AI 助手追加");
          }
        }
      }
      services.publishRepo.log(
        existing.id,
        "",
        "plan",
        `由 AI 助手更新排期${nextSchedule ? ` → ${nextSchedule}` : "（已清除日期）"}`,
      );
      emit?.meta("episodes_changed");
      const cardItem = buildEpisodeCardItem(services, updated.id, "排期已更新");
      if (cardItem) {
        emit?.card({
          id: `ep-upd-${updated.id}-${randomUUID().slice(0, 4)}`,
          type: "collection",
          title: "已更新发布排期",
          layout: "single",
          items: [cardItem],
        });
      }
      return text({ ok: true, episode: updated });
    },
  };

  // ── 9. 粉丝趋势、自有作品基线、画像定时任务 ──────────────────────────────
  const publishFollowers: AgentTool<any> = {
    name: "publish_followers",
    label: "自有粉丝趋势（只读）",
    description: "只读查询各平台最新粉丝总量以及近 7 天 / 30 天涨粉变化。",
    parameters: jsonSchema({
      days: { type: "number", description: "回看天数，默认 30，最大 180" },
    }),
    execute: async (_id, params) => {
      const days = Math.min(Math.max(Number(params.days ?? 30), 1), 180);
      const rows = services.publishRepo.followers({ days });
      const grouped = new Map<string, Array<{ day: string; total: number }>>();
      for (const row of rows) {
        if (row.total == null) continue;
        const list = grouped.get(row.platform) ?? [];
        list.push({ day: row.day, total: row.total });
        grouped.set(row.platform, list);
      }
      const summary = [...grouped.entries()].map(([platform, list]) => {
        const sorted = list.sort((a, b) => a.day.localeCompare(b.day));
        const latest = sorted[sorted.length - 1]!;
        const earliest = sorted[0]!;
        const findBefore = (offset: number) => {
          const anchor = Date.parse(`${latest.day}T00:00:00+08:00`) - offset * 864e5;
          let best: { day: string; total: number } | null = null;
          for (const item of sorted) {
            if (Date.parse(`${item.day}T00:00:00+08:00`) <= anchor) best = item;
          }
          return best;
        };
        const d7 = findBefore(7);
        const d30 = findBefore(30);
        return {
          platform,
          latestDay: latest.day,
          total: latest.total,
          gain7d: d7 ? latest.total - d7.total : null,
          gain30d: d30 ? latest.total - d30.total : latest.total - earliest.total,
          points: sorted.length,
        };
      });
      return text({
        totalFollowers: summary.reduce((s, r) => s + r.total, 0),
        platforms: summary,
      });
    },
  };

  const ownBaselineSummary: AgentTool<any> = {
    name: "own_baseline_summary",
    label: "自有历史作品基线（只读）",
    description:
      "只读统计我方已同步历史作品的样本数、均播、中位播放、均赞、分平台表现与 Top5 爆款，用于分析外部爆款链接或评估选题时做真实数据对比。",
    parameters: jsonSchema({
      platform: { type: "string", description: "可选平台过滤，如 bilibili、douyin、xhs / xiaohongshu" },
    }),
    execute: async (_id, params) => {
      return text(
        computeOwnBaseline(
          services,
          typeof params.platform === "string" ? params.platform : undefined,
        ),
      );
    },
  };

  const scheduleConfigGet: AgentTool<any> = {
    name: "schedule_config_get",
    label: "查看画像定时配置",
    description: "只读查看指定画像的每日自动情报采集与复盘定时配置。",
    parameters: jsonSchema({ personaId: { type: "string" } }, ["personaId"]),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      if (!services.personas.get(personaId))
        throw new Error(`画像不存在：${personaId}`);
      return text(services.schedules.ensure(personaId));
    },
  };

  const personaScheduleUpdate: AgentTool<any> = {
    name: "persona_schedule_update",
    label: "更新画像定时配置",
    description: "开启/关闭或修改当前画像的每日自动情报采集时间、复盘时间与采集平台。",
    parameters: jsonSchema(
      {
        personaId: { type: "string" },
        enabled: { type: "boolean" },
        intelTime: { type: "string", description: "HH:MM（如 08:30）" },
        reviewTime: { type: "string", description: "HH:MM（如 21:00）" },
        platforms: {
          type: "array",
          items: { type: "string", enum: [...PLATFORMS] },
        },
      },
      ["personaId"],
    ),
    execute: async (_id, params) => {
      const personaId = String(params.personaId);
      if (!services.personas.get(personaId))
        throw new Error(`画像不存在：${personaId}`);
      const checkTime = (val: unknown, name: string) => {
        if (val === undefined) return undefined;
        const s = String(val).trim();
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) {
          throw new Error(`${name} 须为 HH:MM 24 小时制格式，如 08:30`);
        }
        return s;
      };
      const updated = services.schedules.update(personaId, {
        enabled: params.enabled === undefined ? undefined : Boolean(params.enabled),
        intelTime: checkTime(params.intelTime, "intelTime"),
        reviewTime: checkTime(params.reviewTime, "reviewTime"),
        platforms: Array.isArray(params.platforms)
          ? (params.platforms as Platform[])
          : undefined,
      });
      return text({ ok: true, schedule: updated });
    },
  };

  return [
    uiAskChoices,
    uiPresentCards,
    uiPresentLinkAnalysis,
    personaCreate,
    personaUpdate,
    accountAdd,
    accountUpdate,
    librarySearch,
    libraryArchive,
    benchmarkUpdate,
    insightUpdate,
    insightDelete,
    calendarList,
    scheduleCreate,
    scheduleUpdate,
    publishFollowers,
    ownBaselineSummary,
    scheduleConfigGet,
    personaScheduleUpdate,
  ];
}
