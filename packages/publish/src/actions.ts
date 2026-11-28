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
import { validateProject } from "./validate.js";
import { fetchXiaoeSnapshot } from "./xiaoe.js";
import { notify } from "./feishu.js";
import { createFollowerCollectors } from "./followers.js";
import { createMetricCollectors } from "./metrics.js";

const NAMES: Record<string, string> = {
  bilibili: "B站",
  douyin: "抖音",
  xhs: "小红书",
  channels: "视频号",
  wechat: "公众号",
  youtube: "YouTube",
  x: "X",
  instagram: "Instagram",
  threads: "Threads",
  zsz: "知识站",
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

function siteActive(settings: PublishSettings): boolean {
  return Boolean(
    settings.site && settings.site.enabled !== false,
  );
}

function canPublish(
  platform: string,
  settings: PublishSettings,
): boolean {
  if (platform === "zsz")
    return siteActive(settings) && !settings.site?.salesOnly;
  if (platform === "wechat")
    return (settings.batches ?? [])
      .flat()
      .includes("wechat");
  return !(settings.disabled ?? []).includes(platform);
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
  ) {}

  private settings(): PublishSettings {
    return this.config.get();
  }

  private driver(): PublishDriver {
    return new PublishDriver(this.settings());
  }

  private projectOf(episode: PublishEpisode, data: unknown) {
    const settings = this.settings();
    return {
      dir: path.relative(
        settings.rootPath || path.dirname(episode.dir),
        episode.dir,
      ),
      data,
    };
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
    const only = options.only?.length ? options.only : null;
    let todo = Object.keys(project.platforms || {}).filter(
      (platform) =>
        canPublish(platform, settings) &&
        !project.platforms[platform].skip &&
        (!only || only.includes(platform)),
    );
    const disabled = todo.filter((platform) =>
      (settings.disabled ?? []).includes(platform),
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
    if (todo.includes("x")) {
      const existing = await checks
        .xExisting(project.platforms.x.text)
        .catch(() => null);
      if (existing) {
        this.repo.setTask(
          episode.id,
          "x",
          String(existing.state),
          existing.detail ?? "",
          { url: existing.url },
        );
        todo = todo.filter((platform) => platform !== "x");
      }
    }
    if (todo.includes("youtube")) {
      const rows = await checks
        .ytRows(project.platforms.youtube.title)
        .catch(() => null);
      if (rows && rows.length) {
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
        else
          this.repo.setTask(
            episode.id,
            "youtube",
            "awaiting_user",
            `Studio 里已有 ${rows.length} 条同标题视频：${rows.join("；")}`,
          );
      }
    }
    if (todo.includes("instagram")) {
      const existing = await checks
        .igExisting(
          project.platforms.instagram.caption,
          project.schedule,
        )
        .catch(() => null);
      if (existing) {
        this.repo.setTask(
          episode.id,
          "instagram",
          existing.state,
          existing.detail ?? "",
          { url: (existing as any).url },
        );
        todo = todo.filter((platform) => platform !== "instagram");
      }
    }
    if (todo.includes("threads")) {
      const existing = await checks
        .threadsExisting(project.platforms.threads.text)
        .catch(() => null);
      if (existing) {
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
    if (todo.includes("zsz")) {
      const courses = await checks
        .zszCourses(project.platforms.zsz.title)
        .catch(() => []);
      if (courses.length) {
        this.repo.setTask(
          episode.id,
          "zsz",
          courses[0]!.vis === "published"
            ? "published"
            : "scheduled",
          "后台已有同名课程",
        );
        todo = todo.filter((platform) => platform !== "zsz");
      }
    }
    const lead = 30;
    if (
      todo.includes("zsz") &&
      !options.now &&
      project.schedule &&
      Date.parse(project.schedule) - Date.now() > (lead + 10) * 60000
    ) {
      this.repo.setTask(
        episode.id,
        "zsz",
        "pending",
        `定时前 ${lead} 分钟自动建课（知识站没有定时，转码完即上线）`,
      );
      todo = todo.filter((platform) => platform !== "zsz");
    }
    if (!todo.length)
      return { started: [], table: this.table(episode.id) };

    for (const platform of todo)
      this.repo.setTask(episode.id, platform, "pending", "");
    let loggedOut: string[] = [];
    try {
      const login = await driver.checkLogin(
        todo.filter((platform) => platform !== "zsz"),
      );
      loggedOut = todo.filter(
        (platform) =>
          platform !== "zsz" && login[platform] && !login[platform]!.ok,
      );
    } catch (error) {
      console.error(
        "开跑前登录检查出错：",
        error instanceof Error ? error.message : error,
      );
    }
    const loginPages: Record<string, string> = {
      wechat: "https://mp.weixin.qq.com/",
      bilibili:
        "https://member.bilibili.com/platform/upload/video/frame",
      xhs: "https://creator.xiaohongshu.com/publish/publish?source=official&target=video",
      douyin:
        "https://creator.douyin.com/creator-micro/content/upload",
      channels:
        "https://channels.weixin.qq.com/platform/post/create",
      youtube: "https://studio.youtube.com/",
      x: "https://x.com/home",
      instagram: "https://www.instagram.com/",
      threads: "https://www.threads.com/",
    };
    if (loggedOut.length)
      await notify(
        settings,
        `🔑 ${episode.name}\n这些平台没登录：${loggedOut
          .map((platform) => NAMES[platform] ?? platform)
          .join("、")}\n请现在在专用 Chrome 里扫码，其他平台先跑\n${loggedOut
          .map((platform) => loginPages[platform] ?? "")
          .filter(Boolean)
          .join("\n")}`,
      );
    await notify(
      settings,
      `🚀 开始发布：${episode.name}\n定时：${project.schedule ? project.schedule.replace("T", " ").slice(0, 16) : "立即"}\n本轮：${todo.map((platform) => NAMES[platform] ?? platform).join("、")}`,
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
    };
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
      "zsz",
    ].filter(
      (platform) =>
        !batches.flat().includes(platform) &&
        canPublish(platform, settings),
    );
    if (rest.length) batches.push(rest);
    const started: string[] = [];
    for (const batch of batches) {
      const current = batch.filter((platform) =>
        todo.includes(platform),
      );
      if (!current.length) continue;
      started.push(...current);
      try {
        const result = await driver.runBatch(
          this.projectOf(episode as any, project),
          current,
          onState,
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
          `❌ ${episode.name}\n${current.map((platform) => NAMES[platform] ?? platform).join("、")} 这一批没跑起来：${message}`,
        );
      }
    }
    for (const platform of todo) {
      const result = last[platform];
      if (!result) continue;
      const task = this.repo.getTask(episode.id, platform);
      if (!task || task.state !== "filled") continue;
      if (platform !== "zsz") {
        try {
          const shot = await driver.screenshot(result.tabId);
          const dir = path.join(episode.dir, "发布档案");
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(
            path.join(dir, `${platform}.jpg`),
            shot,
          );
        } catch (error) {
          this.repo.log(
            episode.id,
            platform,
            "screenshot-error",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      if (platform === "douyin") {
        const topics = await driver
          .evaluate(
            result.tabId,
            `[...new Set([...document.querySelectorAll('[data-mention]')].map(e=>e.innerText.trim()).filter(Boolean))]`,
          )
          .catch(() => []);
        const expected = (
          project.platforms.douyin.topics || []
        ).length;
        if (topics.length !== expected) {
          this.repo.setTask(
            episode.id,
            "douyin",
            "awaiting_user",
            `话题只识别了 ${topics.length}/${expected} 个，发之前请补`,
          );
          continue;
        }
      }
      if ((settings.manual ?? []).includes(platform)) {
        this.repo.setTask(
          episode.id,
          platform,
          "awaiting_user",
          project.schedule
            ? "已设定时，核对后点「定时发布」"
            : "核对后点发布",
        );
        continue;
      }
      if (platform === "zsz") {
        const courses = await checks.zszCourses(
          project.platforms.zsz.title,
        );
        if (courses.length === 1)
          this.repo.setTask(
            episode.id,
            "zsz",
            courses[0]!.vis === "published"
              ? "published"
              : "scheduled",
            courses[0]!.vis === "published"
              ? "已上线"
              : "转码中，完成后自动上线",
          );
        else
          this.repo.setTask(
            episode.id,
            "zsz",
            "failed",
            `后台同名课程有 ${courses.length} 节`,
          );
        continue;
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
      else
        this.repo.setTask(
          episode.id,
          platform,
          "awaiting_user",
          (submit as any).reason,
        );
    }
    await notify(
      settings,
      `📋 ${episode.name} 本轮结束\n${this.table(episode.id)}`,
    );
    return { started, table: this.table(episode.id) };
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
    { notifyReport = true }: { notifyReport?: boolean } = {},
  ): Promise<{
    total: number;
    lines: string[];
    collected: number;
  }> {
    const episode = this.repo.getEpisode(episodeId);
    if (!episode) throw new Error("没有这一期");
    const project = readProject(episode.dir);
    if (!project) throw new Error("读不到 publish.json");
    const settings = this.settings();
    const collectors = createMetricCollectors(
      this.driver(),
      settings,
    ) as Record<string, (input: any) => Promise<any>>;
    const day = dayOf(Date.now());
    const lines: string[] = [];
    let total = 0;
    let collected = 0;
    const tasks = this.repo
      .getTasks(episodeId)
      .filter(
        (task) =>
          canPublish(task.platform, settings) &&
          collectors[task.platform] &&
          project.platforms?.[task.platform] &&
          task.state === "published",
      );
    if (!tasks.length)
      return { total: 0, lines, collected: 0 };
    const driver = this.driver();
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
      total += metric.views || 0;
      const field = (label: string, value: any) =>
        value == null ? "" : `｜${label} ${value}`;
      lines.push(
        `${NAMES[task.platform] ?? task.platform}：播放 ${metric.views ?? "-"}${field("赞", metric.likes)}${field("评", metric.comments)}${field("藏", metric.favorites)}${field("转", metric.shares)}${Object.entries(
          metric.extra || {},
        )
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
        }${episode.name.split(/[｜|]/)[0]}】全平台播放 ${total}\n${lines.join("\n")}${
          boardUrl ? `\n\n看板：${boardUrl}` : ""
        }`,
      );
    }
    return { total, lines, collected };
  }

  async collectAllMetrics(): Promise<{
    episodes: number;
    collected: number;
    total: number;
    lines: string[];
  }> {
    const published = this.repo.episodes().filter((episode) =>
      this.repo
        .getTasks(episode.id)
        .some((task) => task.state === "published"),
    );
    let collected = 0;
    let total = 0;
    const lines: string[] = [];
    for (const episode of published) {
      const result = await this.collectMetrics(episode.id, {
        notifyReport: false,
      });
      collected += result.collected;
      total += result.total;
      lines.push(
        `【${episode.episode ? `${episode.episode} 期 ` : ""}${episode.name.split(/[｜|]/)[0]}】${result.lines.join("｜")}`,
      );
    }
    if (published.length) {
      const settings = this.settings();
      const followers = await this.collectFollowers().catch(() => ({}));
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

  async syncSales(
    { history = true }: { history?: boolean } = {},
  ): Promise<{
    days: number;
    today: string;
    orders: number;
    error: string;
  }> {
    const settings = this.settings();
    const site = settings.site;
    if (!site || site.enabled === false)
      throw new Error("小鹅通站点未启用");
    if (site.salesOnly !== true && site.provider !== "xiaoe")
      throw new Error("当前不是小鹅通销售站点");
    const owner = randomUUID();
    const until = Date.now() + 120000;
    const previousUntil = Number(
      this.repo.getMeta("siteSyncUntil") || 0,
    );
    if (previousUntil > Date.now())
      throw new Error("销售同步正在进行");
    this.repo.setMeta("siteSyncUntil", String(until));
    this.repo.setMeta("siteSyncOwner", owner);
    let failure: Error | null = null;
    try {
      const snapshot = await fetchXiaoeSnapshot(
        this.driver(),
        settings,
        { history },
      );
      if (
        this.repo.getMeta("siteSyncOwner") !== owner ||
        Number(this.repo.getMeta("siteSyncUntil") || 0) <=
          Date.now()
      )
        throw new Error("销售同步租约已过期，请重试");
      const saved = this.settings().site;
      if (
        !saved ||
        saved.enabled === false ||
        saved.provider !== "xiaoe" ||
        saved.shopName !== site.shopName ||
        String(saved.base ?? "").replace(/\/$/, "") !==
          String(site.base ?? "").replace(/\/$/, "")
      )
        throw new Error("站点配置已变更，请重新同步");
      if (snapshot.days) {
        this.repo.saveXiaoeDays(
          snapshot.days,
          String(site.shopName),
        );
        this.repo.setMeta(
          "siteHistoryDay",
          snapshot.today.day,
        );
      }
      this.repo.saveXiaoeLive(
        snapshot.today,
        snapshot.orders,
        String(site.shopName),
        { ordersError: snapshot.ordersError },
      );
      if (snapshot.error)
        this.repo.setMeta("siteError", snapshot.error);
      return {
        days: snapshot.days?.length ?? 0,
        today: snapshot.today.day,
        orders: snapshot.orders?.length ?? 0,
        error: snapshot.error,
      };
    } catch (error) {
      failure =
        error instanceof Error ? error : new Error(String(error));
      throw failure;
    } finally {
      if (this.repo.getMeta("siteSyncOwner") === owner) {
        if (failure)
          this.repo.setMeta(
            "siteError",
            failure.message.slice(0, 200),
          );
        this.repo.setMeta("siteSyncUntil", "0");
        this.repo.setMeta("siteSyncOwner", "");
      }
    }
  }

  async syncSite(): Promise<{
    days: number;
    channels: number;
    campaigns: number;
    campaignsOn: boolean;
  }> {
    const settings = this.settings();
    const site = settings.site;
    if (!site || site.enabled === false)
      throw new Error("知识站未启用");
    if (site.salesOnly || site.provider === "xiaoe")
      throw new Error("小鹅通销售同步尚未迁移到这个服务");
    const base = String(site.base ?? "").replace(/\/$/, "");
    const admin = base + String(site.adminPath ?? "/admin");
    const dashboardApi = String(
      site.dashboardApi ?? "/api/admin/dashboard",
    );
    const driver = this.driver();
    await driver.ensure();
    const data = await driver.withTab(
      admin,
      (tab) =>
        driver.evaluate(
          tab,
          `fetch(${JSON.stringify(dashboardApi)},{credentials:'include'}).then(r=>r.ok?r.json():null).then(x=>x&&({reg:x.registrationTrend,rev:x.revenueTrend,ch:x.channelStats,camp:x.campaignStats||null}))`,
        ),
      { wait: 8000 },
    );
    if (!data)
      throw new Error(
        "知识站后台接口没有返回数据（管理员登录可能已失效）",
      );
    const days: Record<
      string,
      {
        reg: number;
        vip: number;
        orders: number;
        revenue: number;
      }
    > = {};
    for (const row of data.reg || [])
      days[row.date] = {
        reg: row.count || 0,
        vip: row.vipCount || 0,
        orders: 0,
        revenue: 0,
      };
    for (const row of data.rev || [])
      Object.assign(
        (days[row.date] ||= {
          reg: 0,
          vip: 0,
          orders: 0,
          revenue: 0,
        }),
        {
          orders: row.count || 0,
          revenue: row.revenue || 0,
        },
      );
    const sourceLabels: Record<string, string> = {
      twitter: "X",
      bilibili: "B站",
      douyin: "抖音",
      xiaohongshu: "小红书",
      coze: "Coze 官方",
      friend: "朋友推荐",
      youtube: "YouTube",
      ai_search: "AI 搜索",
      creator: "创作者推荐",
      offline: "线下活动",
      wechat: "微信",
      wechat_miniapp: "微信小程序",
      other: "其他渠道",
      unknown: "未填写",
    };
    this.repo.saveSiteDays(
      Object.entries(days).map(([day, row]) => ({
        day,
        ...row,
      })),
    );
    this.repo.saveSiteChannels(
      (data.ch || []).map((channel: any) => ({
        source: String(channel.source ?? ""),
        label:
          sourceLabels[channel.source] ?? String(channel.source ?? ""),
        reg: Number(channel.registeredCount || 0),
        vip: Number(channel.vipCount || 0),
        orders: Number(channel.orderCount || 0),
        revenue: Number(channel.revenue || 0),
      })),
    );
    this.repo.saveSiteCampaigns(
      (data.camp || []).map((campaign: any) => ({
        campaign: String(campaign.campaign ?? ""),
        sources: (campaign.sources || []).join(","),
        reg: Number(campaign.registeredCount || 0),
        vip: Number(campaign.vipCount || 0),
        orders: Number(campaign.orderCount || 0),
        revenue: Number(campaign.revenue || 0),
      })),
    );
    const campaignsOn = Boolean(data.camp);
    this.repo.setMeta("siteCampaigns", campaignsOn ? "on" : "off");
    this.repo.setMeta("siteSyncedAt", new Date().toISOString());
    return {
      days: Object.keys(days).length,
      channels: (data.ch || []).length,
      campaigns: (data.camp || []).length,
      campaignsOn,
    };
  }

  async collectAccountTraffic(
    skip: string[] = [],
  ): Promise<Array<{ id: string; count?: number; error?: string }>> {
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
      error?: string;
    }> = [];
    const currentTargets = () => publishAccountTargets(settings);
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
          this.repo.saveAccountVideos(
            target.id,
            rows,
            new Date().toISOString(),
            uid,
          );
          result.push({ id: target.id, count: rows.length });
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
    const collectors = createFollowerCollectors(
      this.driver(),
      settings,
    ) as Record<string, () => Promise<any>>;
    const disabled = new Set([
      ...(settings.disabled ?? []),
      ...skip,
    ]);
    const output: Record<string, any> = {};
    for (const [platform, collect] of Object.entries(collectors)) {
      if (
        (platform === "zsz" && settings.site?.salesOnly) ||
        (only && !only.includes(platform)) ||
        disabled.has(platform)
      )
        continue;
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
          ...((settings.batches ?? []).flat().includes("wechat")
            ? ["wechat"]
            : []),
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
    const pages: Record<string, string> = {
      wechat: "https://mp.weixin.qq.com/",
      bilibili:
        "https://member.bilibili.com/platform/upload/video/frame",
      xhs: "https://creator.xiaohongshu.com/publish/publish?source=official&target=video",
      douyin:
        "https://creator.douyin.com/creator-micro/content/upload",
      channels:
        "https://channels.weixin.qq.com/platform/post/create",
      youtube: "https://studio.youtube.com/",
      x: "https://x.com/home",
      instagram: "https://www.instagram.com/",
      threads: "https://www.threads.com/",
    };
    if (settings.site && settings.site.enabled !== false)
      pages.zsz =
        String(settings.site.base ?? "").replace(/\/$/, "") +
        String(settings.site.adminPath ?? "/admin");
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
            const info = await (
              globalThis as any
            ).chrome.tabs.get(tab);
            if (/login|passport|signin/i.test(info.url))
              return false;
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
          }\n发布前请在专用 Chrome 里重新扫码：${page}`,
        );
      }
    }
    return output;
  }

  async openLogin(ids: string[]): Promise<void> {
    const pages: Record<string, string> = {
      wechat: "https://mp.weixin.qq.com/",
      bilibili:
        "https://member.bilibili.com/platform/upload/video/frame",
      xhs: "https://creator.xiaohongshu.com/publish/publish?source=official&target=video",
      douyin:
        "https://creator.douyin.com/creator-micro/content/upload",
      channels:
        "https://channels.weixin.qq.com/platform/post/create",
      youtube: "https://studio.youtube.com/",
      x: "https://x.com/home",
      instagram: "https://www.instagram.com/",
      threads: "https://www.threads.com/",
    };
    const site = this.settings().site;
    if (site && site.enabled !== false)
      pages.zsz = String(site.base ?? "").replace(/\/$/, "") +
        String(site.adminPath ?? "/admin");
    const urls = (ids.length ? ids : Object.keys(pages))
      .map((id) => pages[id])
      .filter((url): url is string => Boolean(url));
    await this.driver().openForLogin(urls);
  }
}
