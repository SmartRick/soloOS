/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  PublishEpisode,
  PublishRepository,
} from "@maitian/db";
import type {
  PublishConfigService,
  PublishSettings,
} from "./config.js";
import { publishAccountTargets } from "./accounts.js";
import { createAccountCollectors } from "./account-collectors.js";
import { createChecks } from "./checks.js";
import { PublishDriver, sleep } from "./driver.js";
import {
  articleAvailable,
  startArticleJob,
} from "./article.js";
import {
  autoMatchAccountVideoLinks,
  type AutoMatchedTaskLink,
} from "./link-matcher.js";
import { validateProject } from "./validate.js";
import { notify } from "./feishu.js";
import { createFollowerCollectors } from "./followers.js";
import { createMetricCollectors } from "./metrics.js";
import { STORE_URL } from "./plugin.js";
import { holdPublishLock } from "./publish-lock.js";

function batchPlan(settings: PublishSettings): string[][] {
  const batches = [...(settings.batches ?? [])];
  const rest = [
    "bilibili",
    "xhs",
    "douyin",
    "channels",
    "youtube",
    "x",
    "instagram",
    "threads",
  ].filter(
    (platform) =>
      !batches.flat().includes(platform) &&
      canPublish(platform, settings),
  );
  if (rest.length) batches.push(rest);
  return batches;
}

const OPTIONAL_PLATFORMS = ["kuaishou", "zhihu", "wechat"] as const;
const FORCE_MANUAL_PLATFORMS = new Set([
  "bilibili",
  "douyin",
  "xhs",
  "channels",
  "kuaishou",
  "zhihu",
  "wechat",
]);

const BASE_LOGIN_PAGES: Record<string, string> = {
  wechat: "https://mp.weixin.qq.com/",
  bilibili: "https://member.bilibili.com/platform/upload/video/frame",
  xhs: "https://creator.xiaohongshu.com/publish/publish?source=official&target=video",
  douyin: "https://creator.douyin.com/creator-micro/content/upload",
  channels: "https://channels.weixin.qq.com/platform/post/create",
  kuaishou: "https://cp.kuaishou.com/article/publish/video",
  zhihu: "https://www.zhihu.com/upload-video",
  youtube: "https://studio.youtube.com/",
  x: "https://x.com/home",
  instagram: "https://www.instagram.com/",
  threads: "https://www.threads.com/",
};

const NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  kuaishou: "快手",
  zhihu: "知乎",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
};

const STATE_CN: Record<string, string> = {
  planned: "计划中",
  pending: "等待",
  running: "处理中",
  filled: "已填写",
  awaiting_user: "待你点发布",
  scheduled: "已定时",
  published: "已发布",
  failed: "异常",
  not_logged_in: "未登录",
  stopped: "已停止",
  skipped: "已跳过",
};

const LOCKED = [
  "filled",
  "awaiting_user",
  "scheduled",
  "published",
];

function dataDir(): string {
  return path.resolve(
    process.env.MAITIAN_DATA_DIR ?? path.join(process.cwd(), "data"),
  );
}

function dayOf(time: number): string {
  return new Date(time + 8 * 3600e3).toISOString().slice(0, 10);
}

function bjTime(value: unknown): string {
  if (value === null || value === undefined || value === "")
    return "";
  const text = String(value);
  if (/^(\d{10}|\d{13})$/.test(text)) {
    const milliseconds =
      text.length === 13 ? Number(text) : Number(text) * 1000;
    return new Date(milliseconds + 8 * 3600e3)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
  }
  if (/T/.test(text) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const milliseconds = Date.parse(text);
    return Number.isFinite(milliseconds)
      ? new Date(milliseconds + 8 * 3600e3)
          .toISOString()
          .slice(0, 19)
          .replace("T", " ")
      : "";
  }
  const match = text.match(
    /(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2}):(\d{2})(?::(\d{2}))?/,
  );
  if (!match) return "";
  const pad = (input: string) => String(input).padStart(2, "0");
  return `${match[1]}-${pad(match[2]!)}-${pad(match[3]!)} ${pad(match[4]!)}:${match[5]}:${match[6] || "00"}`;
}

function readProject(
  directory: string,
): Record<string, any> | null {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(directory, "publish.json"),
        "utf8",
      ),
    );
  } catch {
    return null;
  }
}

function platformEnabled(
  platform: string,
  settings: PublishSettings,
): boolean {
  if (platform === "zsz") return false;
  if ((OPTIONAL_PLATFORMS as readonly string[]).includes(platform))
    return (settings.batches ?? []).flat().includes(platform);
  return true;
}

function canPublish(
  platform: string,
  settings: PublishSettings,
): boolean {
  return (
    platformEnabled(platform, settings) &&
    !(settings.disabled ?? []).includes(platform)
  );
}

export interface SyncActionResult {
  changed: boolean;
  results: Record<string, any>;
  table: string;
}

export class PublishActions {
  constructor(
    private readonly repo: PublishRepository,
    private readonly config: PublishConfigService,
    private readonly driverOverride?: PublishDriver,
    private readonly options: { dataDir?: string } = {},
  ) {}

  private dataDirectory(): string {
    return this.options.dataDir
      ? path.resolve(this.options.dataDir)
      : dataDir();
  }

  private async holdUnchecked(
    settings: PublishSettings,
    episode: { id: string; name: string },
    platform: string,
    why: unknown,
    verb: "没有上传" | "没有提交" = "没有上传",
  ): Promise<void> {
    const retry =
      verb === "没有上传"
        ? "用 maitian run --force 重跑"
        : "再跑一次 maitian submit";
    const reason = String(why || "没有结果")
      .replace(/\s+/g, " ")
      .slice(0, 180);
    const detail = `查重失败，${verb}：${reason}。确认线上没有重复后，${retry}`;
    this.repo.setTask(episode.id, platform, "awaiting_user", detail);
    await notify(
      settings,
      `⚠️ ${episode.name}\n${NAMES[platform] ?? platform} ${detail}`,
    );
  }

  private async lookupExisting<T>(
    settings: PublishSettings,
    episode: { id: string; name: string },
    platform: string,
    fn: () => Promise<T>,
    options: {
      verb?: "没有上传" | "没有提交";
      fail?: (value: T) => string;
    } = {},
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    const verb = options.verb ?? "没有上传";
    try {
      const value = await fn();
      const why = options.fail?.(value) ?? "";
      if (why) {
        await this.holdUnchecked(settings, episode, platform, why, verb);
        return { ok: false };
      }
      return { ok: true, value };
    } catch (error) {
      await this.holdUnchecked(
        settings,
        episode,
        platform,
        error instanceof Error ? error.message : error,
        verb,
      );
      return { ok: false };
    }
  }

  private settings(): PublishSettings {
    return this.config.get();
  }

  private driver(): PublishDriver {
    if (this.driverOverride) return this.driverOverride;
    const settings = this.settings();
    return new PublishDriver({
      ...settings,
      rootPath: this.config.resolveRoot(settings.rootPath),
    });
  }

  private projectOf(episode: PublishEpisode, data: unknown) {
    const root = this.config.resolveRoot();
    return {
      dir: path.relative(
        root || path.dirname(episode.dir),
        episode.dir,
      ),
      data,
    };
  }

  private helpTip(settings: PublishSettings): string {
    if (settings.learnLinks === false) return "";
    const day = new Date().toLocaleDateString("sv-SE");
    if (this.repo.getMeta("learnTipDay") === day) return "";
    this.repo.setMeta("learnTipDay", day);
    return "\n\n💡 平台改版或卡住了：交流群和踩坑手册 https://github.com/CzzzzzzJ/mdldm-maitian#交流群 ；完整教程 https://www.mdldm.club/ai-course-promotion?utm_source=maitian&utm_medium=app&utm_campaign=maitian-error";
  }

  private table(episodeId: string): string {
    return this.repo
      .getTasks(episodeId)
      .map(
        (task) =>
          `${NAMES[task.platform] ?? task.platform}：${STATE_CN[task.state] ?? task.state}${
            task.detail ? `（${task.detail.slice(0, 80)}）` : ""
          }${task.url ? ` ${task.url}` : ""}`,
      )
      .join("\n");
  }

  planDirectory(directory: string): string | null {
    const project = readProject(directory);
    if (!project) throw new Error("读不到 publish.json");
    const id = String(project.id);
    if (this.repo.getEpisode(id)) return null;
    this.repo.upsertEpisode({
      id,
      episode: project.episode ?? null,
      name: String(project.name),
      dir: directory,
      schedule: project.schedule || null,
    });
    this.repo.saveSnapshot(id, project);
    const settings = this.settings();
    for (const platform of Object.keys(project.platforms || {})) {
      if (!platformEnabled(platform, settings)) continue;
      const disabled = (settings.disabled ?? []).includes(platform);
      this.repo.setTask(
        id,
        platform,
        project.platforms[platform].skip || disabled
          ? "skipped"
          : "planned",
        project.platforms[platform].skip
          ? String(project.platforms[platform].skip).slice(0, 80)
          : disabled
            ? "已在系统里停用"
            : "",
      );
    }
    this.repo.log(id, "", "plan", directory);
    return String(project.name);
  }

  scanPlans(): string[] {
    const root = this.config.resolveRoot();
    if (!root || !fs.existsSync(root)) return [];
    const output: string[] = [];
    const walk = (directory: string, depth: number) => {
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(directory, {
          withFileTypes: true,
        });
      } catch {
        return;
      }
      if (entries.some((entry) => entry.name === "publish.json")) {
        try {
          const project = readProject(directory);
          if (
            project?.schedule &&
            Date.parse(project.schedule) > Date.now() &&
            !this.repo.getEpisode(String(project.id))
          ) {
            const name = this.planDirectory(directory);
            if (name) output.push(name);
          }
        } catch {
          // Invalid project directories stay untouched.
        }
        return;
      }
      if (depth < 3)
        for (const entry of entries)
          if (
            entry.isDirectory() &&
            !entry.name.startsWith(".") &&
            !entry.name.startsWith("_")
          )
            walk(path.join(directory, entry.name), depth + 1);
    };
    walk(root, 0);
    return output;
  }

  async adoptEpisode(directory: string): Promise<{
    id: string;
    table: string;
  }> {
    const project = readProject(directory);
    if (!project) throw new Error("读不到 publish.json");
    const settings = this.settings();
    const id = String(project.id);
    this.repo.upsertEpisode({
      id,
      episode: project.episode ?? null,
      name: String(project.name),
      dir: directory,
      schedule: project.schedule || null,
    });
    this.repo.saveSnapshot(id, project);
    for (const platform of Object.keys(project.platforms || {})) {
      if (!platformEnabled(platform, settings)) continue;
      if (this.repo.getTask(id, platform)) continue;
      const disabled = (settings.disabled ?? []).includes(platform);
      this.repo.setTask(
        id,
        platform,
        disabled ? "skipped" : "pending",
        disabled ? "已在系统里停用" : "登记的往期",
      );
    }
    await this.syncEpisode(id);
    return { id, table: this.table(id) };
  }

  private async afterPlatform(
    episode: {
      id: string;
      name: string;
      dir: string;
      episode: number | null;
      schedule: string | null;
    },
    project: any,
    settings: PublishSettings,
    driver: PublishDriver,
    checks: ReturnType<typeof createChecks>,
    platform: string,
    result: any,
    forceSubmit = false,
  ): Promise<void> {
    const task = this.repo.getTask(episode.id, platform);
    if (!task || task.state !== "filled") return;
    try {
      const shot = await driver.screenshot(result.tabId);
      const dir = path.join(episode.dir, "发布档案");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${platform}.jpg`), shot);
    } catch (error) {
      this.repo.log(
        episode.id,
        platform,
        "screenshot-error",
        error instanceof Error ? error.message : String(error),
      );
    }
    if (platform === "douyin") {
      const topics = await driver
        .evaluate(
          result.tabId,
          `[...new Set([...document.querySelectorAll('[data-mention]')].map(e=>e.innerText.trim()).filter(Boolean))]`,
        )
        .catch(() => []);
      const expected = (project.platforms.douyin.topics || [])
        .length;
      if (topics.length !== expected) {
        this.repo.setTask(
          episode.id,
          "douyin",
          "awaiting_user",
          `话题只识别了 ${topics.length}/${expected} 个，发之前请补`,
        );
        return;
      }
    }
    // 国内平台（含快手、知乎、公众号）永远停在待人点发布，不代点最终发布。
    if (
      FORCE_MANUAL_PLATFORMS.has(platform) ||
      (!forceSubmit && (settings.manual ?? []).includes(platform))
    ) {
      this.repo.setTask(
        episode.id,
        platform,
        "awaiting_user",
        project.schedule
          ? "已设定时，核对后点「定时发布」"
          : "核对后点发布",
      );
      return;
    }
    if (
      platform !== "x" &&
      platform !== "instagram" &&
      platform !== "threads" &&
      platform !== "youtube"
    ) {
      this.repo.setTask(
        episode.id,
        platform,
        "awaiting_user",
        project.schedule
          ? "已设定时，核对后点「定时发布」"
          : "核对后点发布",
      );
      return;
    }
    const submit =
      platform === "x"
        ? await checks.xSubmit(
            result.tabId,
            project.platforms.x.text,
            project.schedule,
          )
        : platform === "instagram"
          ? await checks.igSubmit(
              result.tabId,
              project.platforms.instagram.caption,
              project.schedule,
            )
          : platform === "threads"
            ? await checks.threadsSubmit(
                result.tabId,
                project.platforms.threads.text,
                project.schedule,
              )
            : await checks.ytSubmit(
                result.tabId,
                project.platforms.youtube.title,
                project.schedule,
              );
    this.repo.log(
      episode.id,
      platform,
      "submit",
      JSON.stringify(submit),
    );
    if (submit.ok)
      this.repo.setTask(
        episode.id,
        platform,
        (submit as any).state,
        (submit as any).detail || "",
        { url: (submit as any).url },
      );
    else {
      this.repo.setTask(
        episode.id,
        platform,
        "awaiting_user",
        (submit as any).reason,
      );
      await notify(
        settings,
        `⚠️ ${episode.name}\n${NAMES[platform] ?? platform} 没有自动提交：${(submit as any).reason}${this.helpTip(settings)}`,
      );
    }
  }

  async publishEpisode(
    directory: string,
    options: {
      only?: string[] | null;
      force?: boolean;
      now?: boolean;
    } = {},
  ): Promise<{ started: string[]; table: string }> {
    if (!fs.existsSync(path.join(directory, "publish.json")))
      throw new Error(`${directory} 里没有 publish.json`);
    const settings = this.settings();
    const only = options.only?.length ? options.only : null;
    if (only?.every((platform) => !canPublish(platform, settings)))
      return { started: [], table: "" };
    const validation = await validateProject(directory, settings);
    if (!validation.ok)
      throw new Error(
        `校验没通过：\n${validation.text.slice(-800)}`,
      );
    const project = readProject(directory)!;
    const episode = {
      id: String(project.id),
      episode: project.episode ?? null,
      name: String(project.name),
      dir: directory,
      schedule: project.schedule || null,
    };
    this.repo.upsertEpisode(episode);
    this.repo.saveSnapshot(episode.id, project, true);
    const onlyPlatforms = options.only?.length ? options.only : null;
    let todo = Object.keys(project.platforms || {}).filter(
      (platform) =>
        canPublish(platform, settings) &&
        !project.platforms[platform].skip &&
        (!onlyPlatforms || onlyPlatforms.includes(platform)),
    );
    const disabled = Object.keys(project.platforms || {}).filter(
      (platform) =>
        !project.platforms[platform].skip &&
        (settings.disabled ?? []).includes(platform) &&
        (!onlyPlatforms || onlyPlatforms.includes(platform)),
    );
    for (const platform of disabled)
      this.repo.setTask(
        episode.id,
        platform,
        "skipped",
        "已在系统里停用",
      );
    todo = todo.filter(
      (platform) => !disabled.includes(platform),
    );
    if (
      todo.includes("x") &&
      project.platforms.x?.mode === "article+quote"
    ) {
      if (!articleAvailable(settings))
        throw new Error(
          "这期 X 是长文模式，只在作者自己的本地插件环境里可用；把 publish.json 里 X 的 mode 去掉，按普通视频帖发",
        );
      todo = todo.filter((platform) => platform !== "x");
      const xTask = this.repo.getTask(episode.id, "x");
      if (!xTask || !LOCKED.includes(xTask.state))
        this.repo.setTask(
          episode.id,
          "x",
          "scheduled",
          "长文模式：定时前 25 分钟由麦田启动长文脚本（长文 + 视频帖引用长文）",
        );
    }
    const locked = todo.filter((platform) =>
      ["filled", "awaiting_user", "scheduled", "published"].includes(
        this.repo.getTask(episode.id, platform)?.state ?? "",
      ),
    );
    if (locked.length && !options.force)
      todo = todo.filter((platform) => !locked.includes(platform));
    if (!todo.length)
      return { started: [], table: this.table(episode.id) };

    const driver = this.driver();
    const checks = createChecks(driver, settings);
    await driver.ensure();
    if (await driver.busy())
      throw new Error("插件里还有一轮在跑，等它结束或先停掉");
    let lockLost: Error | null = null;
    const held = holdPublishLock(this.repo, episode.id, {
      onLost: (error) => {
        lockLost = error;
      },
    });
    const assertLock = () => {
      if (lockLost) throw lockLost;
      held.touch();
    };
    try {
    if (todo.includes("x")) {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "x",
        () => checks.xExisting(project.platforms.x.text),
      );
      if (!checked.ok) {
        todo = todo.filter((platform) => platform !== "x");
      } else if (checked.value) {
        this.repo.setTask(
          episode.id,
          "x",
          String(checked.value.state),
          checked.value.detail ?? "",
          { url: checked.value.url },
        );
        todo = todo.filter((platform) => platform !== "x");
      }
    }
    if (todo.includes("youtube")) {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "youtube",
        () => checks.ytRows(project.platforms.youtube.title),
        {
          fail: (rows) =>
            rows == null ? "YouTube Studio 列表没读到" : "",
        },
      );
      if (!checked.ok) {
        todo = todo.filter((platform) => platform !== "youtube");
      } else if (checked.value && checked.value.length) {
        const rows = checked.value;
        todo = todo.filter((platform) => platform !== "youtube");
        const url = (rows[0]!.match(/https:\S+/) || [])[0];
        if (
          rows.length === 1 &&
          /已安排|定时|首播|公开/.test(rows[0]!) &&
          !/草稿|待处理/.test(rows[0]!)
        )
          this.repo.setTask(
            episode.id,
            "youtube",
            /已安排|定时|首播/.test(rows[0]!)
              ? "scheduled"
              : "published",
            rows[0]!.replace(/ https:\S+/, ""),
            { url },
          );
        else {
          this.repo.setTask(
            episode.id,
            "youtube",
            "awaiting_user",
            `Studio 里已有 ${rows.length} 条同标题视频：${rows.join("；")}`,
          );
          await notify(
            settings,
            `⚠️ ${episode.name}\nYouTube Studio 里已有同标题视频（${rows.join("；")}），没有再上传，请先处理`,
          );
        }
      }
    }
    if (todo.includes("instagram")) {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "instagram",
        () =>
          checks.igExisting(
            project.platforms.instagram.caption,
            project.schedule,
          ),
      );
      if (!checked.ok) {
        todo = todo.filter((platform) => platform !== "instagram");
      } else if (checked.value) {
        const existing = checked.value;
        const count = Number((existing as any).count ?? 0);
        this.repo.setTask(
          episode.id,
          "instagram",
          count > 1 ? "awaiting_user" : existing.state,
          existing.detail ?? "",
          { url: (existing as any).url },
        );
        todo = todo.filter((platform) => platform !== "instagram");
        if (count > 1)
          await notify(
            settings,
            `⚠️ ${episode.name}\nInstagram ${existing.detail}，请去定时内容里删掉多余的`,
          );
      }
    }
    if (todo.includes("threads")) {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "threads",
        () => checks.threadsExisting(project.platforms.threads.text),
      );
      if (!checked.ok) {
        todo = todo.filter((platform) => platform !== "threads");
      } else if (checked.value) {
        const existing = checked.value;
        this.repo.setTask(
          episode.id,
          "threads",
          existing.state,
          existing.detail ?? "",
          { url: (existing as any).url },
        );
        todo = todo.filter((platform) => platform !== "threads");
      }
    }
    if (!todo.length) {
      await notify(
        settings,
        `📋 ${episode.name}\n本轮没有需要现在上传的平台\n${this.table(episode.id)}`,
      );
      return { started: [], table: this.table(episode.id) };
    }

    for (const platform of todo)
      this.repo.setTask(episode.id, platform, "pending", "");
    let loggedOut: string[] = [];
    try {
      const login = await driver.checkLogin(todo);
      loggedOut = todo.filter(
        (platform) => login[platform] && !login[platform]!.ok,
      );
    } catch (error) {
      console.error(
        "开跑前登录检查出错：",
        error instanceof Error ? error.message : error,
      );
    }
    const loginPages: Record<string, string> = { ...BASE_LOGIN_PAGES };
    if (loggedOut.length)
      await notify(
        settings,
        `🔑 ${episode.name}\n这些平台没登录：${loggedOut
          .map((platform) => NAMES[platform] ?? platform)
          .join("、")}\n请现在在专用 Chrome 里扫码，其他平台先跑；扫完 20 分钟内会自动补跑\n${loggedOut
          .map((platform) => loginPages[platform] ?? "")
          .filter(Boolean)
          .join("\n")}`,
      );
    const order = batchPlan(settings)
      .map((batch) =>
        batch
          .filter((platform) => todo.includes(platform))
          .map((platform) => NAMES[platform] ?? platform)
          .join("+"),
      )
      .filter(Boolean)
      .join(" → ");
    await notify(
      settings,
      `🚀 开始发布：${episode.name}\n定时：${project.schedule ? project.schedule.replace("T", " ").slice(0, 16) : "立即"}\n本轮：${todo.map((platform) => NAMES[platform] ?? platform).join("、")}\n顺序：${order}`,
    );
    const last: Record<string, any> = {};
    const onState = (state: any) => {
      const mapped =
        state.status === "待你发布" ||
        state.status === "已填写"
          ? "filled"
          : state.status === "异常" ||
              state.status === "上传超时"
            ? "failed"
            : state.status === "未登录"
              ? "not_logged_in"
              : state.status === "已停止"
                ? "stopped"
                : state.status === "跳过"
                  ? "skipped"
                  : "running";
      const tail = (state.logs || [])
        .filter((log: any) => log.kind === "err")
        .slice(-1)[0];
      const detail =
        mapped === "running"
          ? String(state.status || "").replace(/ *\d+%/, "")
          : mapped === "filled"
            ? ""
            : tail
              ? tail.msg
              : state.status;
      last[state.id] = {
        state: mapped,
        tabId: state.tabId,
        logs: state.logs || [],
      };
      this.repo.setTask(
        episode.id,
        state.id,
        mapped,
        detail,
        { tabId: state.tabId },
      );
      this.repo.log(
        episode.id,
        state.id,
        "state",
        `${state.status} ${detail}`,
      );
      if (mapped === "failed" || mapped === "not_logged_in")
        void notify(
          settings,
          `⚠️ ${episode.name}\n${NAMES[state.id] ?? state.id}：${
            mapped === "failed" ? "异常" : "未登录"
          }，${detail}${this.helpTip(settings)}`,
        );
    };
    const batches = batchPlan(settings);
    const started: string[] = [];
    for (const batch of batches) {
      const current = batch.filter((platform) =>
        todo.includes(platform),
      );
      if (!current.length) continue;
      assertLock();
      started.push(...current);
      this.repo.log(
        episode.id,
        current.join(","),
        "start-batch",
        settings.driver || "direct",
      );
      try {
        const result = await driver.runBatch(
          this.projectOf(episode as any, project),
          current,
          onState,
          () => {
            void notify(
              settings,
              `⏳ ${episode.name}\n这批 2 分钟没有新状态，可能卡住了，请看一下`,
            );
          },
        );
        for (const state of result)
          if (state?.id) last[state.id] = state;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        for (const platform of current)
          this.repo.setTask(
            episode.id,
            platform,
            "failed",
            message,
          );
        await notify(
          settings,
          `❌ ${episode.name}\n${current.map((platform) => NAMES[platform] ?? platform).join("、")} 这一批没跑起来：${message}${this.helpTip(settings)}`,
        );
      }
    }
    const after = (platform: string, result: any) =>
      this.afterPlatform(
        episode,
        project,
        settings,
        driver,
        checks,
        platform,
        result,
      );
    const runAfter = async (platform: string) => {
      const result = last[platform];
      if (!result) return;
      await after(platform, result);
      const task = this.repo.getTask(episode.id, platform);
      if (
        !task ||
        !["awaiting_user", "scheduled", "published"].includes(
          task.state,
        )
      )
        return;
      await notify(
        settings,
        `${
          task.state === "awaiting_user" ? "👉" : "✅"
        } ${episode.name}\n${NAMES[platform] ?? platform}：${
          STATE_CN[task.state] ?? task.state
        }${task.detail ? `，${task.detail}` : ""}${
          task.url ? `\n${task.url}` : ""
        }`,
      );
    };
    for (const platform of todo) await runAfter(platform);
    let retry = loggedOut.filter(
      (platform) =>
        this.repo.getTask(episode.id, platform)?.state ===
        "not_logged_in",
    );
    for (let index = 0; retry.length && index < 20; index++) {
      await sleep(60000);
      assertLock();
      const login = await driver
        .checkLogin(retry)
        .catch(
          () =>
            ({} as Record<
              string,
              { ok: boolean; reason?: string }
            >),
        );
      const ready = retry.filter(
        (platform) => login[platform]?.ok,
      );
      if (!ready.length) continue;
      retry = retry.filter(
        (platform) => !ready.includes(platform),
      );
      try {
        const result = await driver.runBatch(
          this.projectOf(episode as any, project),
          ready,
          onState,
        );
        for (const state of result)
          if (state?.id) last[state.id] = state;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        for (const platform of ready)
          this.repo.setTask(
            episode.id,
            platform,
            "failed",
            message,
          );
        continue;
      }
      for (const platform of ready) await runAfter(platform);
    }
    if (retry.length)
      await notify(
        settings,
        `⚠️ ${episode.name}\n${retry
          .map((platform) => NAMES[platform] ?? platform)
          .join("、")} 20 分钟内还没登录，没补跑；登录后运行 maitian run <目录> --only ${retry.join(",")}`,
      );
    await notify(
      settings,
      `📋 ${episode.name} 本轮结束\n${this.table(episode.id)}`,
    );
    return { started, table: this.table(episode.id) };
    } finally {
      held.release();
    }
  }

  async submitEpisode(
    episodeId: string,
    platform: string,
  ): Promise<{
    state: string;
    detail: string;
    url: string | null;
  }> {
    const pages: Record<
      string,
      [RegExp, string]
    > = {
      instagram: [
        /instagram\.com/,
        `!!document.querySelector('[role=dialog] [contenteditable=true]')`,
      ],
      threads: [
        /threads\.(com|net)/,
        `!![...document.querySelectorAll('div[role=dialog]')].find(d=>d.querySelector('[contenteditable=true]')&&d.querySelector('video'))`,
      ],
      youtube: [
        /studio\.youtube\.com/,
        `!!document.querySelector('ytcp-uploads-dialog')`,
      ],
      x: [
        /(x|twitter)\.com/,
        `!!document.querySelector('[data-testid=tweetTextarea_0]')`,
      ],
    };
    const page = pages[platform];
    if (!page)
      throw new Error(
        `maitian submit 只支持 ${Object.keys(pages).join(
          " / ",
        )}；国内平台由你自己点发布`,
      );
    const episode = this.repo.getEpisode(episodeId);
    if (!episode)
      throw new Error("没有这一期，先 maitian status 看 id");
    const project = readProject(episode.dir);
    if (!project) throw new Error("读不到 publish.json");
    const data = project.platforms?.[platform];
    if (!data || data.skip)
      throw new Error(
        `publish.json 里没有 ${platform}，或已设 skip`,
      );
    const task = this.repo.getTask(episodeId, platform);
    if (
      task &&
      ["scheduled", "published"].includes(task.state)
    )
      throw new Error(
        `${NAMES[platform] ?? platform} 已经是「${
          STATE_CN[task.state]
        }」，不再提交`,
      );
    const settings = this.settings();
    const driver = this.driver();
    const checks = createChecks(driver, settings);
    await driver.ensure();
    const held = holdPublishLock(this.repo, episode.id);
    try {
    if (platform === "instagram") {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "instagram",
        () => checks.igExisting(data.caption, project.schedule),
        { verb: "没有提交" },
      );
      if (!checked.ok)
        throw new Error(`${NAMES[platform] ?? platform} 查重失败，没有提交`);
      if (checked.value)
        throw new Error(
          "Instagram 上已经有这一期（定时内容或主页），不再提交",
        );
    }
    if (platform === "x") {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "x",
        () => checks.xExisting(data.text),
        { verb: "没有提交" },
      );
      if (!checked.ok)
        throw new Error(`${NAMES[platform] ?? platform} 查重失败，没有提交`);
      if (checked.value)
        throw new Error("X 上已经有这条，不再提交");
    }
    if (platform === "threads") {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "threads",
        () => checks.threadsExisting(data.text),
        { verb: "没有提交" },
      );
      if (!checked.ok)
        throw new Error(`${NAMES[platform] ?? platform} 查重失败，没有提交`);
      if (checked.value)
        throw new Error("Threads 主页上已经有这条，不再提交");
    }
    if (platform === "youtube") {
      const checked = await this.lookupExisting(
        settings,
        episode,
        "youtube",
        () => checks.ytRows(data.title),
        {
          verb: "没有提交",
          fail: (rows) =>
            rows == null ? "YouTube Studio 列表没读到" : "",
        },
      );
      if (!checked.ok)
        throw new Error(`${NAMES[platform] ?? platform} 查重失败，没有提交`);
      const rows = checked.value;
      if (
        rows &&
        (rows.length > 1 ||
          rows.some(
            (row: string) => !/草稿|待处理|上传|处理中/.test(row),
          ))
      )
        throw new Error(
          `YouTube Studio 里已有：${rows.join(
            "；",
          )}，不再提交`,
        );
    }
    const [pattern, ready] = page;
    const candidates: number[] = [];
    for (const tab of await driver.adoptTabs(pattern))
      if (
        await driver
          .evaluate(tab, ready)
          .catch(() => false)
      )
        candidates.push(tab);
    if (candidates.length !== 1)
      throw new Error(
        `专用 Chrome 里填好的 ${
          NAMES[platform] ?? platform
        } 发帖页有 ${candidates.length} 个，要恰好 1 个才提交`,
      );
    this.repo.log(
      episodeId,
      platform,
      "manual-submit",
      `tab ${candidates[0]}`,
    );
    this.repo.setTask(
      episodeId,
      platform,
      "filled",
      "手动提交",
    );
    try {
      await this.afterPlatform(
        episode,
        project,
        settings,
        driver,
        checks,
        platform,
        { state: "filled", tabId: candidates[0] },
        true,
      );
    } catch (error) {
      this.repo.setTask(
        episodeId,
        platform,
        "awaiting_user",
        `手动提交出错：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
    const current = this.repo.getTask(episodeId, platform)!;
    if (
      ["scheduled", "published"].includes(current.state)
    )
      await notify(
        settings,
        `✅ ${episode.name}\n${
          NAMES[platform] ?? platform
        }（maitian submit）：${STATE_CN[current.state]}${
          current.detail ? `，${current.detail}` : ""
        }`,
      );
    return {
      state: current.state,
      detail: current.detail,
      url: current.url,
    };
    } finally {
      held.release();
    }
  }

  async syncEpisode(
    episodeId: string,
    selected?: string[],
    { quiet = false }: { quiet?: boolean } = {},
  ): Promise<SyncActionResult> {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) throw new Error("没有这一期");
    const project = readProject(episode.dir);
    if (!project) throw new Error("读不到 publish.json");
    const settings = this.settings();
    const platforms = project.platforms ?? {};
    const ids = (
      selected?.length ? selected : Object.keys(platforms)
    ).filter(
      (platform) =>
        canPublish(platform, settings) &&
        platforms[platform] &&
        !platforms[platform].skip,
    );
    if (!ids.length)
      return {
        changed: false,
        results: {},
        table: this.table(episodeId),
      };

    const driver = this.driver();
    await driver.ensure();
    const before = this.table(episodeId);
    const results =
      (await driver.links(
        this.projectOf(episode, project),
        ids,
      )) ?? {};
    let touched = false;
    for (const [platform, value] of Object.entries(results)) {
      const status = String(value?.status ?? "");
      const state = /定时|审核|转码/.test(status)
        ? "scheduled"
        : value?.url || /已发布|已上线/.test(status)
          ? "published"
          : null;
      const time = bjTime(value?.time);
      if (
        time &&
        platforms[platform] &&
        /已发布|已上线|定时|审核/.test(status)
      ) {
        platforms[platform].published_at = time;
        platforms[platform].published_title =
          platforms[platform].published_title ||
          platforms[platform].title ||
          platforms[platform].shortTitle ||
          "";
        touched = true;
      }
      this.repo.log(
        episodeId,
        platform,
        "links",
        JSON.stringify(value),
      );
      if (state)
        this.repo.setTask(
          episodeId,
          platform,
          state,
          [value?.status, value?.note]
            .filter(Boolean)
            .join("，"),
          {
            url: value?.url || undefined,
            publishedAt: time || undefined,
            publishedTitle:
              platforms[platform]?.published_title,
          },
        );
      if (
        state === "scheduled" &&
        project.schedule &&
        value?.time
      ) {
        let timeValue =
          typeof value.time === "number" ? value.time : NaN;
        const match =
          typeof value.time === "string" &&
          value.time.match(
            /(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D+(\d{1,2}):(\d{2})/,
          );
        if (match)
          timeValue = Date.parse(
            `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}T${match[4]!.padStart(2, "0")}:${match[5]}:00+08:00`,
          );
        const warningKey = `timewarn:${episodeId}:${platform}`;
        if (
          timeValue &&
          Math.abs(timeValue - Date.parse(project.schedule)) >
            60000 &&
          Date.now() -
            Number(this.repo.getMeta(warningKey) || 0) >
            60 * 60000
        ) {
          this.repo.setMeta(warningKey, String(Date.now()));
          await notify(
            settings,
            `⚠️ ${episode.name}\n${
              NAMES[platform] ?? platform
            }平台上记录的定时是 ${new Date(
              timeValue + 8 * 3600e3,
            )
              .toISOString()
              .slice(0, 16)
              .replace("T", " ")}，计划是 ${project.schedule
              .slice(0, 16)
              .replace("T", " ")}，请去作品管理改`,
          );
        }
      }
    }
    if (touched) {
      try {
        fs.writeFileSync(
          path.join(episode.dir, "publish.json"),
          `${JSON.stringify(project, null, 2)}\n`,
        );
        this.repo.saveSnapshot(episodeId, project, true);
      } catch (error) {
        console.error(
          "发布时间没写回工程：",
          error instanceof Error ? error.message : error,
        );
      }
    }
    const tasks = this.repo.getTasks(episodeId);
    try {
      fs.writeFileSync(
        path.join(episode.dir, "发布记录.json"),
        `${JSON.stringify(
          {
            updatedAt: new Date().toISOString(),
            platforms: Object.fromEntries(
              tasks.map((task) => [
                task.platform,
                {
                  name: NAMES[task.platform] ?? task.platform,
                  state:
                    STATE_CN[task.state] ?? task.state,
                  url: task.url || "",
                  detail: task.detail || "",
                },
              ]),
            ),
          },
          null,
          2,
        )}\n`,
      );
    } catch (error) {
      console.error(
        "发布记录没写进 NAS：",
        error instanceof Error ? error.message : error,
      );
    }
    try {
      const source = project.source;
      if (typeof source === "string") {
        const markdown = path.join(
          process.env.HOME || process.env.USERPROFILE || "",
          "doc",
          source,
        );
        if (fs.existsSync(markdown)) {
          const line = `> 已发布：${tasks
            .map(
              (task) =>
                `${NAMES[task.platform] ?? task.platform} ${STATE_CN[task.state] ?? task.state}${task.url ? ` ${task.url}` : ""}`,
            )
            .join("；")}（发布中控 ${new Date().toLocaleString("zh-CN", { hour12: false })} 更新）  `;
          const content = fs.readFileSync(markdown, "utf8");
          if (/^> 已发布：.*$/m.test(content))
            fs.writeFileSync(
              markdown,
              content.replace(/^> 已发布：.*$/m, line),
            );
        }
      }
    } catch (error) {
      console.error(
        "发布素材 md 没回填：",
        error instanceof Error ? error.message : error,
      );
    }
    const table = this.table(episodeId);
    const changed = table !== before;
    if (!quiet || changed)
      await notify(
        settings,
        `🔗 ${episode.name} 链接和状态\n${table}`,
      );
    return {
      changed,
      results,
      table,
    };
  }

  async collectMetrics(
    episodeId: string,
    {
      notifyReport = true,
      skip = [],
    }: { notifyReport?: boolean; skip?: string[] } = {},
  ): Promise<{
    total: number;
    totalDelta: number;
    lines: string[];
    collected: number;
  }> {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) throw new Error("没有这一期");
    const project = readProject(episode.dir);
    if (!project) throw new Error("读不到 publish.json");
    const settings = this.settings();
    const driver = this.driver();
    const collectors = createMetricCollectors(
      driver,
      settings,
    ) as Record<string, (input: any) => Promise<any>>;
    const skipSet = new Set(skip);
    const day = dayOf(Date.now());
    const lines: string[] = [];
    let total = 0;
    let totalDelta = 0;
    let collected = 0;
    const tasks = this.repo
      .getTasks(episodeId)
      .filter(
        (task) =>
          !skipSet.has(task.platform) &&
          canPublish(task.platform, settings) &&
          collectors[task.platform] &&
          project.platforms?.[task.platform] &&
          task.state === "published",
      );
    if (!tasks.length)
      return { total: 0, totalDelta: 0, lines, collected: 0 };
    await driver.ensure();
    for (const task of tasks) {
      const collector = collectors[task.platform]!;
      let metric: any = null;
      try {
        metric = await collector({
          url: task.url,
          p: project.platforms[task.platform],
          detail: task.detail,
        });
      } catch (error) {
        this.repo.log(
          episodeId,
          task.platform,
          "metrics-error",
          error instanceof Error ? error.message : String(error),
        );
      }
      if (!metric) {
        lines.push(`${NAMES[task.platform] ?? task.platform}：没读到`);
        continue;
      }
      this.repo.saveMetric(day, episodeId, task.platform, metric);
      collected++;
      const previous = this.repo.prevMetric(
        episodeId,
        task.platform,
        day,
      );
      const delta =
        previous &&
        metric.views != null &&
        previous.views != null
          ? metric.views - previous.views
          : null;
      total += metric.views || 0;
      totalDelta += delta || 0;
      const field = (label: string, value: any) =>
        value == null ? "" : `｜${label} ${value}`;
      lines.push(
        `${NAMES[task.platform] ?? task.platform}：播放 ${
          metric.views ?? "-"
        }${
          delta != null
            ? `（${delta >= 0 ? "+" : ""}${delta}）`
            : ""
        }${field("赞", metric.likes)}${field(
          "评",
          metric.comments,
        )}${field("藏", metric.favorites)}${field(
          "转",
          metric.shares,
        )}${Object.entries(metric.extra || {})
          .filter(([, value]) => value)
          .map(([key, value]) => field(key, value))
          .join("")}`,
      );
      await sleep(3000);
    }
    if (notifyReport) {
      const settings = this.settings();
      const followers = await this.collectFollowers().catch(
        (error) => {
          console.error(
            "采粉丝失败：",
            error instanceof Error ? error.message : error,
          );
          return {};
        },
      );
      const followerLine = Object.entries(followers)
        .map(([platform, value]) =>
          typeof value === "object" && value
            ? `${NAMES[platform] ?? platform} ${
                (value as { total?: number }).total?.toLocaleString(
                  "en-US",
                ) ?? "–"
              }`
            : `${NAMES[platform] ?? platform} ${String(value)}`,
        )
        .join("｜");
      const boardUrl =
        typeof settings.board?.url === "string"
          ? settings.board.url
          : "";
      await notify(
        settings,
        `📊 流量日报 ${dayOf(Date.now())}\n\n粉丝：${followerLine}\n\n【${
          episode.episode ? `${episode.episode} 期 ` : ""
        }${
          episode.name.split(/[｜|]/)[0]
        }】全平台播放 ${total}${
          totalDelta ? `（较上次 ${totalDelta > 0 ? `+${totalDelta}` : totalDelta}）` : ""
        }\n${lines.join("\n")}${
          boardUrl ? `\n\n看板：${boardUrl}` : ""
        }`,
      );
    }
    return { total, totalDelta, lines, collected };
  }

  async collectAllMetrics(skip: string[] = []): Promise<{
    episodes: number;
    collected: number;
    total: number;
    lines: string[];
  }> {
    const settings = this.settings();
    if (settings.accountTrafficAuto === true)
      await this.collectAccountTraffic(skip).catch((error) => {
        console.error(
          "账号作品采集失败：",
          error instanceof Error ? error.message : error,
        );
      });
    const published = this.repo
      .episodes()
      .filter(
        (episode) =>
          Date.now() - Date.parse(episode.createdAt) < 30 * 864e5,
      )
      .filter((episode) =>
        this.repo
          .getTasks(episode.id)
          .some((task) => task.state === "published"),
      );
    let collected = 0;
    let total = 0;
    const lines: string[] = [];
    for (const episode of published) {
      try {
        const result = await this.collectMetrics(episode.id, {
          notifyReport: false,
          skip,
        });
        collected += result.collected;
        total += result.total;
        lines.push(
          `【${episode.episode ? `${episode.episode} 期 ` : ""}${episode.name.split(/[｜|]/)[0]}】全平台播放 ${result.total}${result.totalDelta ? `（较上次 ${result.totalDelta > 0 ? `+${result.totalDelta}` : result.totalDelta}）` : ""}\n${result.lines.join("\n")}`,
        );
      } catch (error) {
        lines.push(
          `【${episode.name.split(/[｜|]/)[0]}】采集出错：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    if (published.length) {
      const settings = this.settings();
      const followers = await this.collectFollowers(undefined, skip).catch(
        () => ({}),
      );
      const followerLine = Object.entries(followers)
        .map(([platform, value]) =>
          typeof value === "object" && value
            ? `${NAMES[platform] ?? platform} ${
                (value as { total?: number }).total?.toLocaleString(
                  "en-US",
                ) ?? "–"
              }`
            : `${NAMES[platform] ?? platform} ${String(value)}`,
        )
        .join("｜");
      const boardUrl =
        typeof settings.board?.url === "string"
          ? settings.board.url
          : "";
      await notify(
        settings,
        `📊 流量日报 ${dayOf(Date.now())}\n\n粉丝：${followerLine}\n\n${lines.join("\n\n")}${
          boardUrl ? `\n\n看板：${boardUrl}` : ""
        }`,
      );
    }
    return {
      episodes: published.length,
      collected,
      total,
      lines,
    };
  }

  async collectAccountTraffic(
    skip: string[] = [],
  ): Promise<
    Array<{
      id: string;
      count?: number;
      matched?: number;
      matches?: AutoMatchedTaskLink[];
      error?: string;
    }>
  > {
    const settings = this.settings();
    const targets = publishAccountTargets(settings).filter(
      (target) =>
        !skip.includes(target.id) &&
        !skip.includes(target.platform),
    );
    if (!targets.length) return [];
    const owner = randomUUID();
    const until = Date.now() + 15 * 60000;
    this.repo.acquireAccountLock(owner, until);
    const driver = this.driver();
    const result: Array<{
      id: string;
      count?: number;
      matched?: number;
      matches?: AutoMatchedTaskLink[];
      error?: string;
    }> = [];
    const currentTargets = () => publishAccountTargets(this.settings());
    const checkTarget = async (
      target: (typeof targets)[number],
    ) => {
      const current = currentTargets().find(
        (candidate) => candidate.id === target.id,
      );
      if (
        !current ||
        current.chromePort !== target.chromePort ||
        current.chromeProfile !== target.chromeProfile ||
        current.uid !== target.uid
      )
        throw new Error("账号配置已变更，请重新采集");
    };
    try {
      for (const target of targets) {
        try {
          await checkTarget(target);
          const fetched = (await driver.withTrafficBrowser(
            target,
            async (accountDriver) => {
              const collectors =
                createAccountCollectors(accountDriver);
              if (target.platform !== "bilibili")
                return {
                  rows: await collectors[
                    target.platform as "douyin" | "xhs"
                  ](),
                };
              const uid = await accountDriver.withTab(
                "https://api.bilibili.com/x/web-interface/nav",
                (tab) =>
                  accountDriver.evaluate(
                    tab,
                    `(()=>{try{const x=JSON.parse((document.querySelector('pre')||document.body).textContent);
      const mid=x.data?.mid; return x.code===0&&x.data?.isLogin&&(typeof mid==='string'||Number.isSafeInteger(mid)) ? String(mid) : ''}catch{return ''}})()`,
                  ),
                { wait: 2500 },
              );
              if (!/^[1-9]\d{0,19}$/.test(uid ?? ""))
                throw new Error("B站没有登录，请先打开个人号登录");
              if (target.uid && target.uid !== uid)
                throw new Error("B站登录账号 UID 与配置不一致");
              const rows = await collectors.bilibili();
              const after = await accountDriver.withTab(
                "https://api.bilibili.com/x/web-interface/nav",
                (tab) =>
                  accountDriver.evaluate(
                    tab,
                    `(()=>{try{const x=JSON.parse((document.querySelector('pre')||document.body).textContent);
      const mid=x.data?.mid; return x.code===0&&x.data?.isLogin&&(typeof mid==='string'||Number.isSafeInteger(mid)) ? String(mid) : ''}catch{return ''}})()`,
                  ),
                { wait: 2500 },
              );
              if (after !== uid)
                throw new Error("B站登录账号在采集过程中变化");
              return { rows, uid };
            },
          )) as
            | Array<{
                id: string;
                title: string;
                url: string;
                views?: number | null;
              }>
            | { rows: any[]; uid?: string | null };
          const { rows, uid = null } = Array.isArray(fetched)
            ? { rows: fetched, uid: null }
            : fetched;
          await checkTarget(target);
          const lock = this.repo.accountLock();
          if (
            Date.now() >= until ||
            lock?.owner !== owner
          )
            throw new Error("采集已超时，请重试");
          const now = new Date().toISOString();
          this.repo.saveAccountVideos(
            target.id,
            rows,
            now,
            uid,
          );
          const matches = autoMatchAccountVideoLinks(
            this.repo,
            [{ platform: target.platform, videos: rows }],
            { now },
          );
          result.push({
            id: target.id,
            count: rows.length,
            matched: matches.length,
            ...(matches.length ? { matches } : {}),
          });
        } catch (error) {
          const message = String(
            error instanceof Error ? error.message : error,
          ).slice(0, 220);
          const lock = this.repo.accountLock();
          if (Date.now() < until && lock?.owner === owner)
            this.repo.setAccountTrafficError(
              target.id,
              message,
            );
          result.push({ id: target.id, error: message });
        }
      }
      return result;
    } finally {
      this.repo.releaseAccountLock(owner);
    }
  }

  async collectFollowers(
    only?: string[],
    skip: string[] = [],
  ): Promise<Record<string, any>> {
    const settings = this.settings();
    const driver = this.driver();
    const collectors = createFollowerCollectors(
      driver,
      settings,
    ) as Record<string, () => Promise<any>>;
    const optedIn = new Set((settings.batches ?? []).flat());
    const disabled = new Set([
      ...(settings.disabled ?? []),
      ...skip,
    ]);
    const entries = Object.entries(collectors).filter(
      ([platform]) =>
        !(
          ((OPTIONAL_PLATFORMS as readonly string[]).includes(platform) &&
            !optedIn.has(platform)) ||
          (only && !only.includes(platform)) ||
          disabled.has(platform)
        ),
    );
    if (!entries.length) return {};
    await driver.ensure();
    const output: Record<string, any> = {};
    for (const [platform, collect] of entries) {
      try {
        const result = await collect();
        if (!result) {
          output[platform] = "没读到";
          continue;
        }
        const backfilled = this.repo.saveFollowers(
          platform,
          result,
        );
        output[platform] = {
          total: result.total,
          backfilled,
        };
      } catch (error) {
        output[platform] = `出错：${
          error instanceof Error
            ? error.message.slice(0, 80)
            : String(error)
        }`;
      }
    }
    return output;
  }

  async checkPlatforms(
    selected: string[],
  ): Promise<Record<string, { ok: boolean; reason?: string }>> {
    const settings = this.settings();
    const optedIn = new Set((settings.batches ?? []).flat());
    const ids = selected.length
      ? selected
      : [
          "bilibili",
          "douyin",
          "xhs",
          "channels",
          "youtube",
          "x",
          "instagram",
          "threads",
          ...OPTIONAL_PLATFORMS.filter((platform) => optedIn.has(platform)),
        ].filter((platform) => canPublish(platform, settings));
    const driver = this.driver();
    await driver.ensure();
    const result = await driver.checkLogin(ids);
    const day = new Date().toLocaleDateString("zh-CN");
    for (const id of ids) {
      const ok = Boolean(result[id]?.ok);
      this.repo.setMeta(`login:${id}`, ok ? "ok" : "out");
      this.repo.setMeta(
        `loginReason:${id}`,
        ok ? "" : (result[id]?.reason ?? "没有结果"),
      );
      this.repo.setMeta(`loginDay:${id}`, day);
    }
    return result;
  }

  async checkKeepAlive(
    ids: string[],
  ): Promise<Record<string, boolean | null>> {
    const settings = this.settings();
    const pages: Record<string, string> = { ...BASE_LOGIN_PAGES };
    const driver = this.driver();
    await driver.ensure();
    const output: Record<string, boolean | null> = {};
    for (const id of ids) {
      const page = pages[id];
      if (!page) continue;
      const ok = await driver
        .withTab(
          page,
          async (tab) => {
            const url = String(
              (await driver
                .evaluate(tab, "String(location.href || '')")
                .catch(() => "")) ?? "",
            );
            if (/login|passport|signin/i.test(url)) return false;
            return !(await driver
              .evaluate(
                tab,
                `/扫码登录/.test(document.body.innerText) && /验证码登录|密码登录/.test(document.body.innerText)`,
              )
              .catch(() => false));
          },
          { wait: 12000 },
        )
        .catch(() => null);
      output[id] = ok;
      if (ok === null) continue;
      const was = this.repo.getMeta(`login:${id}`);
      if (ok && was !== "ok") {
        this.repo.setMeta(`login:${id}`, "ok");
        this.repo.setMeta(`loginReason:${id}`, "");
        this.repo.setMeta(`loginSince:${id}`, String(Date.now()));
      }
      if (!ok && was !== "out") {
        const since = Number(
          this.repo.getMeta(`loginSince:${id}`) || 0,
        );
        this.repo.setMeta(`login:${id}`, "out");
        this.repo.setMeta(
          `loginReason:${id}`,
          since
            ? `登录过期，这次保持了 ${((Date.now() - since) / 3600e3).toFixed(1)} 小时`
            : "登录过期，请重新扫码",
        );
        this.repo.log(
          "",
          id,
          "login-expired",
          since
            ? `保持了 ${((Date.now() - since) / 3600e3).toFixed(1)} 小时`
            : "",
        );
        await notify(
          settings,
          `🔑 ${NAMES[id] ?? id}登录过期了${
            since
              ? `（这次保持了 ${((Date.now() - since) / 3600e3).toFixed(1)} 小时）`
              : ""
          }\n发布前请在专用 Chrome 里重新扫码：${page}${this.helpTip(settings)}`,
        );
      }
    }
    return output;
  }

  async startXArticle(episodeId: string): Promise<{
    started: boolean;
    reason?: string;
    logFile?: string;
  }> {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) throw new Error("没有这一期");
    const project = readProject(episode.dir);
    if (!project) return { started: false, reason: "读不到 publish.json" };
    const x = project.platforms?.x;
    if (!x || x.mode !== "article+quote")
      return { started: false, reason: "不是长文模式" };
    const settings = this.settings();
    if (!articleAvailable(settings))
      return { started: false, reason: "本地插件环境不可用" };
    if (typeof x.article !== "string" || !x.article.trim())
      return { started: false, reason: "publish.json 缺少 X 长文内容" };
    const schedule = String(
      project.schedule ?? episode.schedule ?? "",
    );
    if (!schedule)
      return { started: false, reason: "没有定时时间" };
    const job = await startArticleJob(
      settings,
      {
        article: x.article,
        text: typeof x.text === "string" ? x.text : "",
        video: path.join(
          episode.dir,
          String(project.video ?? "成片.mp4"),
        ),
        schedule,
        hubId: episode.id,
      },
      this.dataDirectory(),
    );
    this.repo.log(
      episode.id,
      "x",
      "article-job",
      `启动长文脚本，日志 ${job.logFile}`,
    );
    await notify(
      settings,
      `🕕 ${episode.name}\nX：启动长文脚本，${new Date(
        Date.parse(schedule),
      )
        .toLocaleTimeString("zh-CN", { hour12: false })
        .slice(0, 5)} 发长文，再发引用长文的视频帖`,
    );
    return {
      started: true,
      logFile: job.logFile,
    };
  }

  async openLogin(ids: string[]): Promise<void> {
    const pages: Record<string, string> = { ...BASE_LOGIN_PAGES };
    const settings = this.settings();
    const selected = ids.length
      ? ids
      : Object.keys(pages).filter((platform) =>
          canPublish(platform, settings),
        );
    const urls = selected
      .map((id) => pages[id])
      .filter((url): url is string => Boolean(url));
    await this.driver().openForLogin(urls);
  }

  async openPluginStore(): Promise<{ url: string }> {
    await this.driver().openForLogin([STORE_URL]);
    return { url: STORE_URL };
  }

  async openAccountLogin(id: string): Promise<{ name: string }> {
    const target = publishAccountTargets(this.settings()).find(
      (candidate) =>
        candidate.id === id && candidate.platform === "bilibili",
    );
    if (!target) throw new Error("请选择已启用的 B站账号");
    await this.driver().openTrafficLogin(target);
    return { name: target.name };
  }
}
