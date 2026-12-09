import fs from "node:fs";
import path from "node:path";
import {
  PUBLISH_PLATFORMS,
  beijingDay,
  type PublishPlatform,
} from "@maitian/shared";

export interface PublishPackageInput {
  id?: string;
  libraryItemId?: number;
  episode?: number | null;
  series?: string;
  title: string;
  angle?: string;
  body?: string;
  notes?: string;
  tags?: string[];
  platforms: PublishPlatform[];
  schedule?: string | null;
  accountName?: string;
}

export interface PublishPackageResult {
  id: string;
  slug: string;
  schedule: string | null;
  platforms: PublishPlatform[];
  markdown: string;
  publishJson: Record<string, unknown>;
  warnings: string[];
}

const DEFAULT_PLATFORMS: PublishPlatform[] = [
  "bilibili",
  "douyin",
  "xhs",
  "channels",
];

function cleanText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

function stripMarkdownForPublish(markdown: string): {
  text: string;
  removedImages: number;
} {
  let removedImages = 0;
  const cleaned = cleanText(markdown)
    .replace(/```[^\n]*\n?([\s\S]*?)\n?```/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, () => {
      removedImages += 1;
      return "";
    })
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "· ")
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, "")
    .replace(/(\*\*|__|~~)([^\n]+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: cleaned, removedImages };
}

function normalizeTags(tags: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim().replace(/^#+/, "").replace(/\s+/g, "");
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

function normalizeSchedule(schedule: string | null | undefined): string | null {
  const raw = (schedule ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(raw)) {
    return `${raw.replace(/\s+/, "T")}:00+08:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) {
    return `${raw}:00+08:00`;
  }
  return raw;
}

function headerSchedule(iso: string | null): string {
  if (!iso) return "";
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  return match ? `${match[1]} ${match[2]}` : iso;
}

function trimChars(text: string, max: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= max) return text.trim();
  return chars.slice(0, max).join("").trim();
}

function charLen(text: string): number {
  return Array.from(text).length;
}

export function safePackageDirName(name: string, fallback = "episode"): string {
  const cleaned = name
    .trim()
    .replace(/\.{2,}/g, "-")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-")
    .replace(/\.+$/g, "")
    .replace(/^\.+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const limited = trimChars(cleaned, 60);
  if (!limited || limited === "." || limited === "..") return fallback;
  return limited;
}

function uniquePlatforms(list: PublishPlatform[]): PublishPlatform[] {
  const valid = new Set<string>(PUBLISH_PLATFORMS);
  const seen = new Set<PublishPlatform>();
  const out: PublishPlatform[] = [];
  for (const item of list) {
    if (!valid.has(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out.length ? out : [...DEFAULT_PLATFORMS];
}

function formatHashLine(tags: string[], limit: number): string {
  return tags
    .slice(0, limit)
    .map((tag) => `#${tag}`)
    .join(" ");
}

function makeShortTitle(title: string): string {
  const cleaned = title.replace(/[｜|：:·•—\-!?！？,，。.()（）【】[\]「」『』]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return trimChars(cleaned || title, 16);
}

export function buildPublishPackage(
  input: PublishPackageInput,
): PublishPackageResult {
  const title = cleanText(input.title) || "未命名内容";
  const angle = cleanText(input.angle ?? "");
  const bodyNormalized = stripMarkdownForPublish(input.body ?? "");
  const notesNormalized = stripMarkdownForPublish(input.notes ?? "");
  const rawBody = bodyNormalized.text;
  const notes = notesNormalized.text;
  const baseBody = rawBody || angle || notes || title;
  const tags = normalizeTags(input.tags);
  const platforms = uniquePlatforms(input.platforms);
  const schedule = normalizeSchedule(input.schedule);
  const series = cleanText(input.series ?? "");
  const episode =
    typeof input.episode === "number" &&
    Number.isInteger(input.episode) &&
    input.episode > 0
      ? input.episode
      : null;

  const day = beijingDay();
  const epPrefix = episode ? `ep${String(episode).padStart(2, "0")}` : day;
  const fallbackSlug = input.libraryItemId
    ? `${epPrefix}-lib-${input.libraryItemId}`
    : `${epPrefix}-draft`;
  const slug = safePackageDirName(
    `${epPrefix}-${trimChars(title, 28)}`,
    fallbackSlug,
  );
  const id = input.id?.trim() ? safePackageDirName(input.id, slug) : slug;

  const warnings: string[] = [];
  if (bodyNormalized.removedImages > 0) {
    warnings.push(
      `正文中包含 ${bodyNormalized.removedImages} 张内联 Markdown 图片，已从纯文本平台文案中移除，如需配图请放入工程目录。`,
    );
  }
  if (!rawBody) {
    warnings.push("正文稿件为空，已暂用创作角度/备注或标题填充，发布前请补充完整文案。");
  }
  warnings.push("工程目录尚未包含「成片.mp4」和「封面/」，放入素材后再执行自动填写。");

  const headerLines = [`# ${title}`, ""];
  if (episode) headerLines.push(`> 序号：${episode}`);
  if (series) headerLines.push(`> 系列：${series}`);
  if (schedule) headerLines.push(`> 定时发布：${headerSchedule(schedule)}`);
  if (input.libraryItemId) headerLines.push(`> 来源内容库：#${input.libraryItemId}`);
  if (input.accountName?.trim()) {
    headerLines.push(`> 账号：${input.accountName.trim()}`);
  }

  const mdSections: string[] = [headerLines.join("\n")];
  if (angle) {
    mdSections.push(`## 一、核心观点\n\n${angle}`);
  }

  const platformPayload: Record<string, Record<string, unknown>> = {};

  for (const platform of platforms) {
    if (platform === "bilibili") {
      if (charLen(title) > 80) {
        warnings.push(`B站标题当前 ${charLen(title)} 字，超过 80 字上限。`);
      }
      const bTitle = trimChars(title, 80);
      const bDesc = angle && rawBody ? `${angle}\n\n${rawBody}` : baseBody;
      const bTags = tags.slice(0, 10);
      platformPayload.bilibili = {
        covers: [],
        title: bTitle,
        desc: bDesc,
        tags: bTags,
      };
      mdSections.push(
        [
          "## 三、B站",
          "",
          "**标题：**",
          bTitle,
          "",
          "**简介：**",
          bDesc,
          "",
          "**标签：**",
          formatHashLine(bTags, 10) || "#干货分享",
        ].join("\n"),
      );
      continue;
    }

    if (platform === "xhs") {
      if (charLen(title) > 20) {
        warnings.push(`小红书标题当前 ${charLen(title)} 字，已建议截断到 20 字内，请手工润色。`);
      }
      const xTitle = trimChars(title, 20);
      const xBody = trimChars(baseBody, 1000);
      if (charLen(baseBody) > 1000) {
        warnings.push(`小红书正文当前 ${charLen(baseBody)} 字，超过 1000 字上限。`);
      }
      const xTopics = tags.slice(0, 10);
      const topicLine = formatHashLine(xTopics, 10);
      platformPayload.xhs = {
        covers: [],
        title: xTitle,
        body: xBody,
        topics: xTopics,
      };
      mdSections.push(
        [
          "## 四、小红书",
          "",
          "**标题：**",
          xTitle,
          "",
          "**正文：**",
          topicLine ? `${xBody}\n\n${topicLine}` : xBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "douyin") {
      if (charLen(title) > 30) {
        warnings.push(`抖音标题当前 ${charLen(title)} 字，超过 30 字上限。`);
      }
      const dTitle = trimChars(title, 30);
      const dBody = trimChars(baseBody, 1000);
      if (charLen(baseBody) > 1000) {
        warnings.push(`抖音正文当前 ${charLen(baseBody)} 字，超过 1000 字上限，已自动截断。`);
      }
      const dTopics = tags.slice(0, 5);
      const topicLine = formatHashLine(dTopics, 5);
      platformPayload.douyin = {
        covers: [],
        title: dTitle,
        body: dBody,
        topics: dTopics,
      };
      mdSections.push(
        [
          "## 五、抖音",
          "",
          "**标题：**",
          dTitle,
          "",
          "**正文：**",
          topicLine ? `${dBody}\n\n${topicLine}` : dBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "channels") {
      const shortTitle = makeShortTitle(title);
      if (charLen(shortTitle) < 6) {
        warnings.push(`视频号短标题「${shortTitle}」不足 6 字，发布前请补充到 6–16 字。`);
      } else if (charLen(title) > 16) {
        warnings.push(`视频号短标题上限 16 字，已生成初稿「${shortTitle}」，请确认。`);
      }
      const cBody = trimChars(baseBody, 1000);
      if (charLen(baseBody) > 1000) {
        warnings.push(`视频号描述当前 ${charLen(baseBody)} 字，超过 1000 字上限，已自动截断。`);
      }
      const cTopics = tags.slice(0, 10);
      const topicLine = formatHashLine(cTopics, 10);
      platformPayload.channels = {
        covers: [],
        shortTitle,
        body: cBody,
        topics: cTopics,
      };
      mdSections.push(
        [
          "## 六、视频号",
          "",
          "**短标题：**",
          shortTitle,
          "",
          "**描述：**",
          topicLine ? `${cBody}\n\n${topicLine}` : cBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "kuaishou") {
      if (charLen(title) > 30) {
        warnings.push(`快手标题当前 ${charLen(title)} 字，超过 30 字上限。`);
      }
      const kTitle = trimChars(title, 30);
      const kBody = trimChars(baseBody, 500);
      if (charLen(baseBody) > 500) {
        warnings.push(`快手正文当前 ${charLen(baseBody)} 字，超过 500 字上限，已自动截断。`);
      }
      const kTopics = tags.slice(0, 5);
      const topicLine = formatHashLine(kTopics, 5);
      platformPayload.kuaishou = {
        covers: [],
        title: kTitle,
        body: kBody,
        topics: kTopics,
      };
      mdSections.push(
        [
          "## 快手",
          "",
          "**标题：**",
          kTitle,
          "",
          "**正文：**",
          topicLine ? `${kBody}\n\n${topicLine}` : kBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "zhihu") {
      if (charLen(title) > 50) {
        warnings.push(`知乎标题当前 ${charLen(title)} 字，超过 50 字上限。`);
      }
      const zTitle = trimChars(title, 50);
      if (charLen(baseBody) > 2000) {
        warnings.push(`知乎正文当前 ${charLen(baseBody)} 字，超过 2000 字建议上限。`);
      }
      const zTopics = tags.slice(0, 10);
      const topicLine = formatHashLine(zTopics, 10);
      platformPayload.zhihu = {
        covers: [],
        title: zTitle,
        body: baseBody,
        topics: zTopics,
      };
      mdSections.push(
        [
          "## 知乎",
          "",
          "**标题：**",
          zTitle,
          "",
          "**正文：**",
          topicLine ? `${baseBody}\n\n${topicLine}` : baseBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "wechat") {
      if (charLen(title) > 64) {
        warnings.push(`公众号标题当前 ${charLen(title)} 字，超过 64 字上限。`);
      }
      const wTitle = trimChars(title, 64);
      const digest = trimChars(angle || baseBody.replace(/\s+/g, " "), 120);
      platformPayload.wechat = {
        covers: [],
        title: wTitle,
        digest,
        body: baseBody,
      };
      mdSections.push(
        [
          "## 公众号",
          "",
          "**标题：**",
          wTitle,
          "",
          "**摘要：**",
          digest,
          "",
          "**正文：**",
          baseBody,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "youtube") {
      if (charLen(title) > 100) {
        warnings.push(`YouTube 标题当前 ${charLen(title)} 字，超过 100 字符上限。`);
      }
      const yTitle = trimChars(title, 100);
      const yDesc = angle && rawBody ? `${angle}\n\n${rawBody}` : baseBody;
      const yTags = tags.slice(0, 15);
      platformPayload.youtube = {
        covers: [],
        title: yTitle,
        desc: yDesc,
        tags: yTags,
      };
      mdSections.push(
        [
          "## 七、YouTube",
          "",
          "**标题：**",
          yTitle,
          "",
          "**简介：**",
          yDesc,
          "",
          "**标签：**",
          yTags.join(", "),
        ].join("\n"),
      );
      continue;
    }

    if (platform === "x") {
      const xText = angle ? `${title}\n\n${angle}` : `${title}\n\n${baseBody}`;
      if (charLen(xText) > 280) {
        warnings.push(`X 推文当前 ${charLen(xText)} 字，超过普通账号 280 字符上限（若发长文/Blue 账号可忽略）。`);
      }
      platformPayload.x = {
        covers: [],
        text: xText,
      };
      mdSections.push(["## 八、X", "", xText].join("\n"));
      continue;
    }

    if (platform === "instagram") {
      const igTopics = formatHashLine(tags, 15);
      const igCaptionRaw = igTopics
        ? `${title}\n\n${baseBody}\n\n${igTopics}`
        : `${title}\n\n${baseBody}`;
      if (charLen(igCaptionRaw) > 2200) {
        warnings.push(`Instagram 配文当前 ${charLen(igCaptionRaw)} 字，超过 2200 字上限。`);
      }
      const igCaption = trimChars(igCaptionRaw, 2200);
      platformPayload.instagram = {
        covers: [],
        caption: igCaption,
      };
      mdSections.push(
        [
          "## 九、Instagram",
          "",
          "> Instagram 正文链接不可点击，话题标签放在末尾。",
          "",
          igCaption,
        ].join("\n"),
      );
      continue;
    }

    if (platform === "threads") {
      const thRaw = angle ? `${title}\n\n${angle}` : `${title}\n\n${baseBody}`;
      if (charLen(thRaw) > 500) {
        warnings.push(`Threads 帖子当前 ${charLen(thRaw)} 字，已截断至 500 字上限。`);
      }
      const thText = trimChars(thRaw, 500);
      const firstTopic = tags[0];
      platformPayload.threads = {
        covers: [],
        text: thText,
        ...(firstTopic ? { topic: firstTopic } : {}),
      };
      mdSections.push(
        [
          "## 十一、Threads",
          "",
          ...(firstTopic ? [`**话题：** ${firstTopic}`, ""] : []),
          thText,
        ].join("\n"),
      );
      continue;
    }
  }

  const markdown = `${mdSections.join("\n\n---\n\n")}\n`;
  const publishJson: Record<string, unknown> = {
    version: 1,
    id,
    ...(episode ? { episode } : {}),
    ...(series ? { series } : {}),
    name: title,
    source_backup: "发布素材.md",
    ...(input.libraryItemId ? { libraryItemId: input.libraryItemId } : {}),
    video: null,
    requiredTags: [],
    ...(schedule ? { schedule } : {}),
    covers: {},
    platforms: platformPayload,
  };

  return {
    id,
    slug,
    schedule,
    platforms,
    markdown,
    publishJson,
    warnings,
  };
}

export function writePublishPackageFiles(
  dir: string,
  pkg: PublishPackageResult,
): { dir: string; markdownPath: string; jsonPath: string } {
  const resolved = path.resolve(dir);
  fs.mkdirSync(resolved, { recursive: true });
  const markdownPath = path.join(resolved, "发布素材.md");
  const jsonPath = path.join(resolved, "publish.json");

  const nextJson: Record<string, unknown> = {
    ...pkg.publishJson,
    platforms: {
      ...((pkg.publishJson.platforms as Record<string, Record<string, unknown>>) ??
        {}),
    },
  };

  // Preserve manual `skip` flags and existing media attachments if publish.json already exists.
  if (fs.existsSync(jsonPath)) {
    try {
      const old = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
        video?: unknown;
        subtitle?: unknown;
        durationSec?: unknown;
        covers?: Record<string, unknown>;
        platforms?: Record<string, { skip?: unknown; covers?: unknown; video?: unknown }>;
      };
      if (typeof old.video === "string" && old.video && !nextJson.video) {
        nextJson.video = old.video;
      }
      if (typeof old.subtitle === "string" && old.subtitle && !nextJson.subtitle) {
        nextJson.subtitle = old.subtitle;
      }
      if (typeof old.durationSec === "number" && !nextJson.durationSec) {
        nextJson.durationSec = old.durationSec;
      }
      if (
        old.covers &&
        typeof old.covers === "object" &&
        !Array.isArray(old.covers) &&
        Object.keys(old.covers).length > 0
      ) {
        nextJson.covers = { ...old.covers };
      }
      const nextPlatforms = nextJson.platforms as Record<
        string,
        Record<string, unknown>
      >;
      for (const [key, value] of Object.entries(old.platforms ?? {})) {
        if (!value || !nextPlatforms[key]) continue;
        if (value.skip) nextPlatforms[key].skip = value.skip;
        if (Array.isArray(value.covers) && value.covers.length > 0) {
          nextPlatforms[key].covers = value.covers;
        }
        if (typeof value.video === "string" && value.video) {
          nextPlatforms[key].video = value.video;
        }
      }
    } catch {
      // Ignore invalid existing publish.json when regenerating.
    }
  }

  fs.writeFileSync(markdownPath, pkg.markdown, "utf8");
  fs.writeFileSync(jsonPath, `${JSON.stringify(nextJson, null, 2)}\n`, "utf8");
  return { dir: resolved, markdownPath, jsonPath };
}
