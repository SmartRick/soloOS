import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { transcriptCapability } from "@maitian/datax";
import type { ContentAnalysis, Platform, Post } from "@maitian/shared";
import type { AppContext } from "./context.js";

export interface ContentRewriteDraft {
  id: string;
  version: number;
  mode: "generate" | "refine";
  style: string;
  targetPlatform: string;
  instruction: string;
  title: string;
  hook: string;
  body: string;
  tags: string[];
  changeNotes: string[];
  model: string;
  createdAt: string;
}

const STYLE_PROMPTS: Record<string, { label: string; guide: string }> = {
  oral: {
    label: "口播脚本",
    guide: "短句口语化、有停顿与节奏感，适合 45-90 秒短视频直接对着念，开头 3 秒直给钩子，结尾有自然互动引导。",
  },
  xhs: {
    label: "小红书图文",
    guide: "标题 ≤20 字有情绪与信息差，正文分段清晰带重点符号/emoji（克制不浮夸），结尾附收藏/评论引导与精准话题标签。",
  },
  tutorial: {
    label: "干货清单",
    guide: "结构化拆成 3-5 个可直接照做的步骤或避坑点，每条有具体动作与反例，去水词、信息密度高。",
  },
  story: {
    label: "故事共鸣",
    guide: "以真实第一人称经历或痛点场景切入，先共情再反转给解法，语言像朋友聊天，不端着、不营销。",
  },
  contrarian: {
    label: "反差观点",
    guide: "挑战行业常见误区，用「多数人以为 X，实际核心是 Y」建立张力，并给出可验证的论据支撑。",
  },
};

const PLATFORM_NAMES: Record<string, string> = {
  xiaohongshu: "小红书",
  xhs: "小红书",
  douyin: "抖音",
  bilibili: "B站",
  channels: "视频号",
  kuaishou: "快手",
  zhihu: "知乎",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function isPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "0.0.0.0" ||
    lower === "::1"
  ) {
    return true;
  }
  const ipKind = net.isIP(lower);
  if (ipKind === 4) {
    const parts = lower.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  }
  if (ipKind === 6) {
    if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80")) {
      return true;
    }
  }
  return false;
}

function collectRawImageUrls(raw: unknown, out: Set<string>, depth = 0): void {
  if (!raw || depth > 5 || out.size >= 16) return;
  if (typeof raw === "string") {
    if (/^https?:\/\//i.test(raw) && !/\.(mp4|mov|m3u8|flv|mp3|wav)(\?|$)/i.test(raw)) {
      out.add(raw);
    }
    return;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) collectRawImageUrls(item, out, depth + 1);
    return;
  }
  if (typeof raw !== "object") return;
  const rec = raw as Record<string, unknown>;
  for (const key of [
    "images",
    "image_list",
    "imageList",
    "pics",
    "pic_list",
    "slides",
    "files",
    "media",
    "note_card",
    "note",
    "item",
  ]) {
    if (key in rec && rec[key]) {
      const val = rec[key];
      if (key === "files" && Array.isArray(val)) {
        for (const f of val) {
          if (f && typeof f === "object") {
            const fr = f as Record<string, unknown>;
            if (fr.kind === "video") continue;
            const u = fr.url ?? fr.url_default ?? fr.src;
            if (typeof u === "string") collectRawImageUrls(u, out, depth + 1);
          }
        }
      } else {
        collectRawImageUrls(val, out, depth + 1);
      }
    }
  }
  for (const urlKey of [
    "url_default",
    "urlDefault",
    "info_list",
    "url_list",
    "url",
    "origin_url",
    "src",
  ]) {
    if (depth > 0 && urlKey in rec && rec[urlKey]) {
      const v = rec[urlKey];
      if (typeof v === "string") {
        collectRawImageUrls(v, out, depth + 1);
      } else if (Array.isArray(v) && v.length) {
        const first = v[0];
        if (typeof first === "string") collectRawImageUrls(first, out, depth + 1);
        else if (first && typeof first === "object" && typeof (first as { url?: unknown }).url === "string") {
          collectRawImageUrls((first as { url: string }).url, out, depth + 1);
        }
      }
    }
  }
}

export function extractPostGalleryUrls(ctx: AppContext, post: Post): string[] {
  const urls = new Set<string>();
  const archived = ctx.core.archive.media({
    platform: post.platform,
    postId: post.postId,
    limit: 30,
  });
  for (const asset of archived) {
    if (asset.kind === "image" || asset.kind === "cover") {
      urls.add(`/api/archive/media/${asset.id}/file`);
    }
  }
  if (post.coverUrl) urls.add(post.coverUrl);
  const raw = ctx.core.posts.raw(post.platform, post.postId);
  if (raw) {
    const rawUrls = new Set<string>();
    collectRawImageUrls(raw, rawUrls);
    for (const u of rawUrls) {
      if (urls.size >= 12) break;
      urls.add(u);
    }
  }
  return [...urls];
}

function guessMimeFromPath(filePath: string, fallback = "image/jpeg"): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return fallback;
}

async function resolveImagesForVision(
  ctx: AppContext,
  post: Post,
  maxImages = 4,
): Promise<Array<{ mimeType: string; data: string }>> {
  const result: Array<{ mimeType: string; data: string }> = [];
  const seen = new Set<string>();

  const pushLocalAsset = (assetId: number) => {
    if (result.length >= maxImages) return;
    const key = `asset:${assetId}`;
    if (seen.has(key)) return;
    seen.add(key);
    const asset = ctx.core.archive.getMedia(assetId);
    if (!asset?.path) return;
    const root = path.resolve(ctx.config.dataDir);
    const fullPath = path.resolve(root, asset.path);
    if (fullPath !== root && !fullPath.startsWith(root + path.sep)) return;
    if (!fs.existsSync(fullPath)) return;
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > 6 * 1024 * 1024) return;
    const mime = (asset.mime || guessMimeFromPath(fullPath))
      .toLowerCase()
      .split(";")[0]!
      .replace("image/jpg", "image/jpeg");
    if (!ALLOWED_IMAGE_MIME.has(mime)) return;
    const data = fs.readFileSync(fullPath).toString("base64");
    result.push({ mimeType: mime, data });
  };

  const gallery = extractPostGalleryUrls(ctx, post);
  for (const url of gallery) {
    if (result.length >= maxImages) break;
    const localMatch = /^\/api\/archive\/media\/(\d+)\/file$/i.exec(url);
    if (localMatch) {
      pushLocalAsset(Number(localMatch[1]));
      continue;
    }
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    try {
      const parsed = new URL(url);
      if (isPrivateHost(parsed.hostname)) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            "user-agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          },
        });
        if (!res.ok) continue;
        const rawMime = (res.headers.get("content-type") || "")
          .toLowerCase()
          .split(";")[0]!
          .trim()
          .replace("image/jpg", "image/jpeg");
        const mime = ALLOWED_IMAGE_MIME.has(rawMime)
          ? rawMime
          : guessMimeFromPath(parsed.pathname, "");
        if (!ALLOWED_IMAGE_MIME.has(mime)) continue;
        const len = Number(res.headers.get("content-length") || 0);
        if (len > 6 * 1024 * 1024) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > 6 * 1024 * 1024) continue;
        result.push({ mimeType: mime, data: buf.toString("base64") });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Skip unreachable CDN image and continue with remaining images
    }
  }
  return result;
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function asStringList(value: unknown, max = 10): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean)
    .slice(0, max);
}

function preservedRewrites(existing: ContentAnalysis | null): ContentRewriteDraft[] {
  const raw = existing?.analysis?.rewrites;
  if (!Array.isArray(raw)) return [];
  return raw as ContentRewriteDraft[];
}

export function getSavedRewrites(analysis: ContentAnalysis | null): ContentRewriteDraft[] {
  return preservedRewrites(analysis);
}

function buildDemoAnalysis(
  ctx: AppContext,
  post: Post,
  existing: ContentAnalysis | null,
): ContentAnalysis {
  const isImage = post.type !== "video";
  const baseText = (post.text || post.title || "").trim();
  const firstSentence =
    baseText.split(/[。！？!?\n]/).find((s) => s.trim())?.trim() ||
    post.title ||
    "开篇直接抛出痛点与核心结论";
  const transcript = isImage
    ? `【图文封面大字】${post.title}\n【画面文字要点】\n1. ${firstSentence}\n2. 对比展示常见误区与可直接照做的 3 步实操方法。\n3. 尾页给出自查清单与评论区互动问题。\n\n【原帖配文】\n${baseText || "（演示样例配文）"}`
    : `${firstSentence}。\n很多人做同类内容一直卡在没流量，其实核心不是不够努力，而是前 3 秒没有把结果和反差讲清楚。\n第一步，先用具体数字或真实案例给出预期；第二步，把复杂流程压缩成 3 个观众 1 分钟内能照做的动作；第三步，结尾抛出低门槛问题引导评论。\n${baseText ? `\n（原帖补充：${baseText.slice(0, 260)}）` : ""}`;

  const rewrites = preservedRewrites(existing);
  return ctx.core.repositories.analyses.save({
    platform: post.platform,
    postId: post.postId,
    version: "v1",
    model: isImage ? "demo/multimodal-vision" : "demo/transcript+ai",
    transcript,
    srt: "",
    features: {
      duration: post.duration ?? (isImage ? null : 68),
      segmentCount: isImage ? 3 : 4,
      wordCount: transcript.replace(/\s/g, "").length,
      hookType: /[?？]|为什么|怎么/.test(firstSentence) ? "提问" : "结果先行 / 反差",
      titleLength: post.title.length,
      mediaKind: isImage ? "image" : "video",
      imagesAnalyzed: post.coverUrl ? 1 : 0,
      source: isImage ? "ai-multimodal-demo" : "demo-transcript",
    },
    analysis: {
      analysisMode: isImage ? "multimodal_image" : "video_transcript_ai",
      transcriptSource: isImage ? "ai-multimodal" : "demo-transcript",
      summary: isImage
        ? `这是一篇高信息密度的${PLATFORM_NAMES[post.platform] ?? post.platform}图文作品，用强对比封面承接点击，再用清单式排版拉高收藏率。`
        : `这是一条节奏紧凑的${PLATFORM_NAMES[post.platform] ?? post.platform}视频作品，前 3 秒先抛出结果/痛点，中段用三步法给出可复用方案。`,
      hook: {
        type: /[?？]|为什么|怎么/.test(firstSentence) ? "提问" : "反差 / 结果承诺",
        firstLine: firstSentence,
        why: "直接命中目标用户的核心痛点并降低理解门槛，前 3 秒/首图即可完成筛选。",
      },
      visualNotes: isImage
        ? [
            "首图主体居中、留白清晰，标题大字与背景形成高对比度，移动端信息流辨识度高。",
            "内页按「痛点 → 拆解 → 清单」递进排版，单页只讲 1 个重点，利于用户划屏与收藏。",
            "配色克制（主色 + 1 个高亮强调色），关键数字与结论用色块框出。",
          ]
        : [
            "封面标题突出核心关键词，建议保持 2 行以内大字，避免遮挡主体人物/画面。",
          ],
      ocrText: isImage ? `${post.title}\n要点：痛点对比 / 3 步实操 / 避坑清单` : "",
      whyItWorks: [
        "切入点具体：围绕单一高频场景展开，读者一眼知道「和我有关」。",
        "结构可扫读：三段式/清单化组织，明显拉高完播与收藏转发意愿。",
        "情绪+干货兼顾：先破除焦虑/误区，再给马上能用上的动作。",
      ],
      structure: [
        { part: "hook", range: isImage ? "首图" : "0-5s", summary: `痛点/反差切入：${firstSentence.slice(0, 60)}` },
        { part: "body", range: isImage ? "第 2-3 页" : "5-28s", summary: "指出常见错误做法并解释底层原因" },
        { part: "body", range: isImage ? "第 4-5 页" : "28-55s", summary: "拆解 3 步可执行方法与真实案例对比" },
        { part: "cta", range: isImage ? "尾页" : "55-68s", summary: "总结自查清单，引导收藏并在评论区交流" },
      ],
      takeaways: [
        "保留「先给反差结论 → 再拆 3 步动作」的骨架，替换成自己画像里的真实案例与数据。",
        "封面大字控制在 10-14 字内，放大结果词与数字词。",
      ],
      reusableAngles: [
        `同结构改写：用「新手最容易踩的 3 个坑」切入你的赛道`,
        `进阶对比版：展示「改前 vs 改后」的真实数据或界面变化`,
        `极简模板版：把步骤浓缩成 1 张一页纸清单提高收藏率`,
      ],
      imagesAnalyzed: post.coverUrl ? 1 : 0,
      rewrites,
    },
    confidence: 0.78,
  });
}

async function runAiStructuredAnalysis(
  ctx: AppContext,
  personaId: string,
  post: Post,
  existing: ContentAnalysis | null,
  options: {
    baseTranscript?: string;
    baseSrt?: string;
    baseFeatures?: Record<string, unknown>;
    signal?: AbortSignal;
  } = {},
): Promise<ContentAnalysis> {
  const persona = ctx.core.personas.get(personaId);
  const isImage = post.type !== "video";
  const images = await resolveImagesForVision(ctx, post, isImage ? 4 : 1);
  const hasTranscript = Boolean(options.baseTranscript?.trim());

  const systemPrompt = [
    "你是资深自媒体内容拆解专家，擅长通过多模态视觉（封面/图文多图）与文案/口播逐字稿分析爆款逻辑。",
    "请严格输出一个合法 JSON 对象（不要输出多余寒暄），字段如下：",
    "{",
    '  "summary": "一句话总结作品核心价值与形式（<=80字）",',
    '  "hook": { "type": "提问|反差|数字承诺|利益承诺|身份故事|场景痛点", "firstLine": "首句/首图主钩子", "why": "为什么能留住人" },',
    '  "ocrText": "从图片/封面中识别提取的关键文字与各页要点（无图则空字符串）",',
    '  "visualNotes": ["画面构图/配色/字体排版/镜头亮点（2-4条）"],',
    '  "whyItWorks": ["为什么值得借鉴/爆款逻辑（3-5条）"],',
    '  "structure": [{ "part": "hook|body|cta", "range": "首图/第2页 或 0-5s", "summary": "该段核心内容" }],',
    '  "takeaways": ["结合当前创作画像的可复用要点（2-4条）"],',
    '  "reusableAngles": ["可直接开拍/洗稿的 3 个延伸选题角度"]',
    "}",
  ].join("\n");

  const userLines = [
    `平台：${PLATFORM_NAMES[post.platform] ?? post.platform}`,
    `类型：${isImage ? "图文/图片作品" : "视频作品"}`,
    `作者：${post.authorName || "未知"}`,
    `标题：${post.title || "（无标题）"}`,
    `标签：${post.hashtags.length ? post.hashtags.map((t) => `#${t}`).join(" ") : "无"}`,
    `公开指标：播放=${post.metrics.views ?? "未提供"}，点赞=${post.metrics.likes}，评论=${post.metrics.comments}，收藏=${post.metrics.favorites}，转发=${post.metrics.shares}`,
    persona
      ? `当前创作者画像：「${persona.name}」赛道=${persona.vertical || "未设"}，定位=${persona.positioning || "未设"}，受众=${persona.audience || "未设"}，文风=${persona.tone || "未设"}`
      : "",
    `原帖正文：\n${(post.text || "（无正文）").slice(0, 4000)}`,
    hasTranscript
      ? `视频转写逐字稿：\n${options.baseTranscript!.slice(0, 8000)}`
      : isImage
        ? `已附上 ${images.length} 张作品图片，请仔细阅读图片中的文字、排版层级、画面元素与每页逻辑，并在 ocrText 中整理出完整可读的图文要点。`
        : `暂无视频逐字稿，已附上 ${images.length} 张封面参考图，请结合封面画面、标题与正文完成拆解。`,
  ].filter(Boolean);

  const completion = await ctx.agent.completePrompt({
    systemPrompt,
    userText: userLines.join("\n\n"),
    images,
    allowTextFallback: true,
    signal: options.signal,
  });

  const parsed = extractJsonObject(completion.text);
  const ocrText =
    typeof parsed?.ocrText === "string" ? parsed.ocrText.trim() : "";
  const transcript = hasTranscript
    ? options.baseTranscript!.trim()
    : [ocrText, post.text?.trim()]
        .filter(Boolean)
        .join("\n\n") || completion.text.slice(0, 4000);

  const hookObj =
    parsed?.hook && typeof parsed.hook === "object"
      ? (parsed.hook as Record<string, unknown>)
      : {};
  const structure = Array.isArray(parsed?.structure)
    ? parsed!.structure
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
        .slice(0, 12)
        .map((s) => ({
          part: String(s.part ?? "body"),
          range: String(s.range ?? ""),
          summary: String(s.summary ?? ""),
        }))
    : [];

  const rewrites = preservedRewrites(existing);
  const analysisMode = hasTranscript
    ? "video_transcript_ai"
    : completion.usedImages > 0
      ? "multimodal_image"
      : "text_ai";

  return ctx.core.repositories.analyses.save({
    platform: post.platform,
    postId: post.postId,
    version: "v1",
    model: completion.model || "agent-multimodal",
    transcript,
    srt: options.baseSrt ?? existing?.srt ?? "",
    features: {
      ...(options.baseFeatures ?? {}),
      duration: post.duration ?? (options.baseFeatures?.duration ?? null),
      wordCount: transcript.replace(/\s/g, "").length,
      segmentCount:
        (options.baseFeatures?.segmentCount as number | undefined) ??
        Math.max(1, structure.length),
      hookType: String(hookObj.type ?? "AI拆解"),
      titleLength: post.title.length,
      mediaKind: isImage ? "image" : "video",
      imagesAnalyzed: completion.usedImages,
      source: hasTranscript
        ? "datax+ai"
        : completion.usedImages > 0
          ? "ai-multimodal"
          : "ai-text",
    },
    analysis: {
      analysisMode,
      transcriptSource: hasTranscript
        ? "datax-transcript+ai"
        : completion.usedImages > 0
          ? "ai-multimodal"
          : "ai-text",
      summary:
        typeof parsed?.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : parsed
            ? ""
            : completion.text.slice(0, 300),
      hook: {
        type: String(hookObj.type ?? "待确认"),
        firstLine: String(
          hookObj.firstLine ?? post.title ?? post.text.slice(0, 100),
        ),
        why: String(hookObj.why ?? ""),
      },
      ocrText,
      visualNotes: asStringList(parsed?.visualNotes, 8),
      whyItWorks: asStringList(parsed?.whyItWorks, 8),
      structure,
      takeaways: asStringList(parsed?.takeaways, 8),
      reusableAngles: asStringList(parsed?.reusableAngles, 6),
      imagesAnalyzed: completion.usedImages,
      rewrites,
    },
    confidence: hasTranscript ? 0.88 : completion.usedImages > 0 ? 0.82 : 0.72,
  });
}

export async function analyzePostSmart(
  ctx: AppContext,
  personaId: string,
  post: Post,
  options: { signal?: AbortSignal } = {},
): Promise<
  | { pending: true; job: string; retryAfterSeconds: number }
  | { pending: false; analysis: ContentAnalysis }
> {
  const existing = ctx.core.analysis.get(post.platform, post.postId);
  if (ctx.config.demo) {
    return {
      pending: false,
      analysis: buildDemoAnalysis(ctx, post, existing),
    };
  }

  const isVideo = post.type === "video";
  const canTranscript = Boolean(
    isVideo && ctx.datax.configured && transcriptCapability(post.platform),
  );

  if (canTranscript) {
    try {
      const res = await ctx.core.analysis.analyze(post);
      if (res.pending) return res;
      if (ctx.agent.configured) {
        try {
          const enriched = await runAiStructuredAnalysis(ctx, personaId, post, existing, {
            baseTranscript: res.analysis.transcript,
            baseSrt: res.analysis.srt,
            baseFeatures: res.analysis.features,
            signal: options.signal,
          });
          return { pending: false, analysis: enriched };
        } catch {
          // Preserve DataX transcript result if AI enrichment fails
        }
      }
      // Re-attach preserved rewrites if any
      const rewrites = preservedRewrites(existing);
      if (rewrites.length) {
        const merged = ctx.core.repositories.analyses.save({
          platform: post.platform,
          postId: post.postId,
          version: res.analysis.version || "v1",
          model: res.analysis.model,
          transcript: res.analysis.transcript,
          srt: res.analysis.srt,
          features: res.analysis.features,
          analysis: { ...res.analysis.analysis, rewrites },
          confidence: res.analysis.confidence,
        });
        return { pending: false, analysis: merged };
      }
      return res;
    } catch (error) {
      if (!ctx.agent.configured) throw error;
      // Fallback smoothly to multimodal AI analysis when DataX transcript fails
    }
  }

  if (!ctx.agent.configured) {
    throw new Error(
      isVideo
        ? "请先在「系统与集成 → AI 与数据集成」配置 AI 多模态模型或 DataXAPI 后再解析。"
        : "解析图文/图片作品需要先在「系统与集成 → AI 与数据集成」配置 AI 模型（支持视觉的多模态模型效果最佳）。",
    );
  }

  const saved = await runAiStructuredAnalysis(ctx, personaId, post, existing, {
    signal: options.signal,
  });
  return { pending: false, analysis: saved };
}

export async function pollAndEnrichTranscript(
  ctx: AppContext,
  personaId: string,
  jobId: string,
  post: Post,
  signal?: AbortSignal,
) {
  const existing = ctx.core.analysis.get(post.platform, post.postId);
  const res = await ctx.core.analysis.poll(jobId, post);
  if (res.pending) return res;
  if (ctx.agent.configured) {
    try {
      const enriched = await runAiStructuredAnalysis(ctx, personaId, post, existing, {
        baseTranscript: res.analysis.transcript,
        baseSrt: res.analysis.srt,
        baseFeatures: res.analysis.features,
        signal,
      });
      return { pending: false as const, analysis: enriched };
    } catch {
      // Keep raw DataX transcript on AI enrichment failure
    }
  }
  const rewrites = preservedRewrites(existing);
  if (rewrites.length) {
    const merged = ctx.core.repositories.analyses.save({
      platform: post.platform,
      postId: post.postId,
      version: res.analysis.version || "v1",
      model: res.analysis.model,
      transcript: res.analysis.transcript,
      srt: res.analysis.srt,
      features: res.analysis.features,
      analysis: { ...res.analysis.analysis, rewrites },
      confidence: res.analysis.confidence,
    });
    return { pending: false as const, analysis: merged };
  }
  return res;
}

export function enqueueMissingRecommendationAnalyses(
  ctx: AppContext,
  personaId: string,
  options: { ids?: number[]; day?: string; force?: boolean } = {},
): {
  total: number;
  queued: number;
  completedNow: number;
  skipped: number;
  jobIds: string[];
} {
  const all = ctx.core.recommendations.list(personaId, options.day);
  const idSet = options.ids?.length ? new Set(options.ids) : null;
  const targets = all.filter((row) => {
    if (!row.post) return false;
    if (idSet) return idSet.has(row.id);
    return row.status !== "ignored";
  });

  if (!targets.length) {
    return { total: 0, queued: 0, completedNow: 0, skipped: 0, jobIds: [] };
  }

  if (ctx.config.demo) {
    let completedNow = 0;
    let skipped = 0;
    for (const row of targets) {
      const post = row.post!;
      const existing = ctx.core.analysis.get(post.platform, post.postId);
      if (existing && !options.force) {
        skipped += 1;
        continue;
      }
      buildDemoAnalysis(ctx, post, existing);
      completedNow += 1;
    }
    return {
      total: targets.length,
      queued: 0,
      completedNow,
      skipped,
      jobIds: [],
    };
  }

  const activeJobs = ctx.core.jobs
    .list({ personaId, limit: 200 })
    .filter(
      (job) =>
        (job.status === "pending" || job.status === "running") &&
        (job.type === "content.transcript" ||
          job.type === "content.transcript_poll"),
    );
  const activeKeys = new Set(
    activeJobs.map((j) => `${j.payload.platform}:${j.payload.postId}`),
  );

  let queued = 0;
  let skipped = 0;
  const jobIds: string[] = [];

  for (const row of targets) {
    const post = row.post!;
    const key = `${post.platform}:${post.postId}`;
    const existing = ctx.core.analysis.get(post.platform, post.postId);
    if ((existing && !options.force) || activeKeys.has(key)) {
      skipped += 1;
      continue;
    }
    if (!ctx.agent.configured && !(post.type === "video" && ctx.datax.configured && transcriptCapability(post.platform))) {
      skipped += 1;
      continue;
    }
    const created = ctx.core.jobs.create({
      type: "content.transcript",
      personaId,
      payload: { personaId, platform: post.platform, postId: post.postId },
    });
    activeKeys.add(key);
    jobIds.push(created.id);
    queued += 1;
  }

  return {
    total: targets.length,
    queued,
    completedNow: 0,
    skipped,
    jobIds,
  };
}

export async function rewritePostWithAi(
  ctx: AppContext,
  personaId: string,
  post: Post,
  input: {
    mode: "generate" | "refine";
    style?: string;
    targetPlatform?: string;
    instruction?: string;
    currentDraft?: {
      title: string;
      hook?: string;
      body: string;
      tags?: string[];
    };
    history?: Array<{ role: "user" | "assistant"; content: string }>;
  },
): Promise<{ draft: ContentRewriteDraft; rewrites: ContentRewriteDraft[] }> {
  const persona = ctx.core.personas.get(personaId);
  const existingAnalysis = ctx.core.analysis.get(post.platform, post.postId);
  const prevRewrites = preservedRewrites(existingAnalysis);
  const nextVersion =
    prevRewrites.reduce((max, r) => Math.max(max, r.version || 0), 0) + 1;
  const styleKey = input.style && STYLE_PROMPTS[input.style] ? input.style : post.type === "video" ? "oral" : "xhs";
  const styleInfo = STYLE_PROMPTS[styleKey]!;
  const targetPlatform = input.targetPlatform || post.platform;
  const targetPlatformLabel = PLATFORM_NAMES[targetPlatform] ?? targetPlatform;
  const instruction = (input.instruction ?? "").trim();

  let draftTitle = "";
  let draftHook = "";
  let draftBody = "";
  let draftTags: string[] = [];
  let changeNotes: string[] = [];
  let modelUsed = "";

  if (ctx.config.demo) {
    modelUsed = "demo/ai-rewrite";
    const baseTopic = post.title || "这个高频创作痛点";
    if (input.mode === "refine" && input.currentDraft) {
      const cmd = instruction || "让表达更自然精炼";
      draftTitle = cmd.includes("短")
        ? input.currentDraft.title.slice(0, 18)
        : input.currentDraft.title.includes("实测")
          ? input.currentDraft.title
          : `${input.currentDraft.title}（精修版）`;
      draftHook =
        cmd.includes("开头") || cmd.includes("故事")
          ? `上周我差点又踩了这个坑——改完第 1 步之后，效果直接翻倍。`
          : input.currentDraft.hook ||
            `先说结论：做「${baseTopic.slice(0, 16)}」别再盲目堆量，抓住这 3 个动作就够了。`;
      draftBody = cmd.includes("精简") || cmd.includes("短")
        ? input.currentDraft.body
            .split(/\n+/)
            .filter(Boolean)
            .slice(0, 4)
            .join("\n\n")
        : `${input.currentDraft.body}\n\n【已按要求调整：${cmd}】\n如果是你，现在最卡的是哪一步？评论区说说你的情况，我抽两条直接给拆解建议。`;
      draftTags = input.currentDraft.tags?.length
        ? input.currentDraft.tags
        : [...post.hashtags.slice(0, 4), persona?.vertical || "干货分享"].filter(Boolean);
      changeNotes = [
        `演示模式已按指令「${cmd}」更新 v${nextVersion} 草稿（接入真实 AI 模型后将做深度重写）。`,
        "保留了原有核心结构与目标平台节奏。",
      ];
    } else {
      const personaTag = persona?.name ? `结合「${persona.name}」视角` : "结合你的真实经历";
      draftTitle =
        targetPlatform === "xiaohongshu" || targetPlatform === "xhs"
          ? `亲测有效！${baseTopic.slice(0, 12)}`
          : `别再绕弯路了：${baseTopic.slice(0, 22)}`;
      draftHook = `很多人刷到类似内容收藏就吃灰，今天我直接用 3 步把最容易落地的做法讲透。`;
      draftBody = [
        `一、为什么多数人一开始就做错了`,
        `直接照搬表面套路，却忽略了自己账号「${persona?.positioning || "核心受众痛点"}」的真实场景。`,
        ``,
        `二、可直接照做的 3 个关键动作（${styleInfo.label}）`,
        `1. 先定单一结果：每条内容只帮观众解决 1 个当下最急的小问题。`,
        `2. 重构开头 3 秒：${personaTag}，把你的真实对比结果或踩坑截图放第一句。`,
        `3. 给出低门槛清单：把复杂流程压缩成 3 条能立刻检查的标准。`,
        ``,
        `三、写在最后`,
        instruction ? `（已融入你的要求：${instruction}）` : `先收藏起来，下次发布前对照检查一遍。`,
        `你平时最头疼哪一步？评论区聊聊，下期专门拆解！`,
      ].join("\n");
      draftTags = [
        ...new Set([
          ...post.hashtags.slice(0, 3),
          styleInfo.label,
          ...(persona?.vertical ? [persona.vertical.split(/[\/、\s]/)[0]!] : []),
        ]),
      ].filter(Boolean);
      changeNotes = [
        `借鉴原作品核心骨架（${existingAnalysis ? "已结合完整解析稿" : "基于原帖文案"}），彻底重组表达与案例，避免生硬照搬。`,
        `已按「${targetPlatformLabel} · ${styleInfo.label}」调整标题长度与分段节奏。`,
      ];
    }
  } else {
    if (!ctx.agent.configured) {
      throw new Error(
        "请先在「系统与集成 → AI 与数据集成」配置 AI 模型后再使用洗稿与修改功能。",
      );
    }

    const systemPrompt = [
      "你是顶级自媒体原创改写（洗稿/二创）编导。核心原则：只借鉴原作品的爆款结构、切入思路与情绪节奏，用全新的表达、案例和当前创作者画像的真实口吻重写，坚决去 AI 味、去营销套话，绝不机械照抄原句。",
      "请严格输出一个合法 JSON 对象，字段如下：",
      "{",
      '  "title": "适配目标平台字数上限的爆款标题",',
      '  "hook": "前 3 秒开场白 / 首图核心钩子句",',
      '  "body": "完整可直接使用的正文或口播脚本（换行清晰）",',
      '  "tags": ["话题标签1", "话题标签2", "话题标签3"],',
      '  "changeNotes": ["说明相对原稿/上一版做了哪些关键改动（2-4条）"]',
      "}",
    ].join("\n");

    const sourceTranscript = existingAnalysis?.transcript?.trim() || "";
    const analysisSummary = existingAnalysis?.analysis
      ? JSON.stringify(
          {
            summary: existingAnalysis.analysis.summary,
            hook: existingAnalysis.analysis.hook,
            whyItWorks: existingAnalysis.analysis.whyItWorks,
            structure: existingAnalysis.analysis.structure,
            visualNotes: existingAnalysis.analysis.visualNotes,
            takeaways: existingAnalysis.analysis.takeaways,
          },
          null,
          2,
        ).slice(0, 3000)
      : "";

    const parts: string[] = [
      `目标平台：${targetPlatformLabel}`,
      `改写风格：${styleInfo.label}（${styleInfo.guide}）`,
      persona
        ? `当前创作者画像：\n- 名称：${persona.name}\n- 赛道：${persona.vertical || "未设"}\n- 定位：${persona.positioning || "未设"}\n- 受众：${persona.audience || "未设"}\n- 文风：${persona.tone || "自然真诚"}\n- 创作禁忌：${persona.taboos.join("、") || "无"}`
        : "",
      `参考原作品：\n- 原平台：${PLATFORM_NAMES[post.platform] ?? post.platform}\n- 原标题：${post.title}\n- 原文案：${(post.text || "无").slice(0, 3000)}`,
      sourceTranscript
        ? `原作品解析逐字稿 / 图文识别：\n${sourceTranscript.slice(0, 5000)}`
        : "",
      analysisSummary ? `结构化拆解要点：\n${analysisSummary}` : "",
    ].filter(Boolean);

    if (input.mode === "refine" && input.currentDraft) {
      parts.push(
        `【当前洗稿草稿（请在此基础上定点修改，未要求改动的部分保持顺畅连贯）】\n标题：${input.currentDraft.title}\n开头钩子：${input.currentDraft.hook || ""}\n正文：\n${input.currentDraft.body}\n标签：${(input.currentDraft.tags ?? []).join("、")}`,
      );
      if (input.history?.length) {
        parts.push(
          `历史修改记录：\n${input.history
            .slice(-6)
            .map((h) => `${h.role === "user" ? "用户" : "助手"}：${h.content}`)
            .join("\n")}`,
        );
      }
      parts.push(`【本轮修改要求】\n${instruction || "整体润色，去掉生硬表达，提升可读性"}`);
    } else {
      parts.push(
        instruction
          ? `【用户额外洗稿要求】\n${instruction}`
          : "请基于以上原作品解析与当前画像，输出一版可直接发布/拍摄的高质量二创洗稿。",
      );
    }

    const completion = await ctx.agent.completePrompt({
      systemPrompt,
      userText: parts.join("\n\n"),
    });
    modelUsed = completion.model;
    const parsed = extractJsonObject(completion.text);
    if (parsed) {
      draftTitle =
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : input.currentDraft?.title || post.title;
      draftHook = typeof parsed.hook === "string" ? parsed.hook.trim() : "";
      draftBody =
        typeof parsed.body === "string" && parsed.body.trim()
          ? parsed.body.trim()
          : completion.text;
      draftTags = asStringList(parsed.tags, 12).map((t) => t.replace(/^#+/, ""));
      changeNotes = asStringList(parsed.changeNotes, 6);
    } else {
      draftTitle = input.currentDraft?.title || `${post.title}（改写版）`;
      draftHook = "";
      draftBody = completion.text;
      draftTags = post.hashtags.slice(0, 5);
      changeNotes = ["AI 已返回改写全文。"];
    }
  }

  const draft: ContentRewriteDraft = {
    id: `rw-${crypto.randomBytes(4).toString("hex")}`,
    version: nextVersion,
    mode: input.mode,
    style: styleKey,
    targetPlatform,
    instruction,
    title: draftTitle,
    hook: draftHook,
    body: draftBody,
    tags: draftTags,
    changeNotes,
    model: modelUsed,
    createdAt: new Date().toISOString(),
  };

  const nextRewrites = [...prevRewrites, draft].slice(-20);
  const baseAnalysisObj = existingAnalysis?.analysis ?? {};
  ctx.core.repositories.analyses.save({
    platform: post.platform,
    postId: post.postId,
    version: existingAnalysis?.version || "v1",
    model: existingAnalysis?.model || modelUsed,
    transcript: existingAnalysis?.transcript || post.text || post.title || "",
    srt: existingAnalysis?.srt || "",
    features: existingAnalysis?.features ?? { titleLength: post.title.length },
    analysis: {
      ...baseAnalysisObj,
      rewrites: nextRewrites,
    },
    confidence: existingAnalysis?.confidence ?? null,
  });

  return { draft, rewrites: nextRewrites };
}
