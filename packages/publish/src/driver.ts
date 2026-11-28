/* eslint-disable @typescript-eslint/no-explicit-any */
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PublishSettings } from "./config.js";
import * as shim from "./chrome-shim.js";
import { PublishBridge } from "./bridge.js";
import { pluginDir } from "./plugin.js";

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

interface LoadedPlugin {
  shim: typeof shim;
  pub: any;
  cdp: any;
}

export class PublishDriver {
  private loaded: LoadedPlugin | null = null;
  private readonly bridge: PublishBridge;

  constructor(private readonly settings: PublishSettings) {
    (globalThis as any).chrome = shim.chrome;
    this.bridge = new PublishBridge(settings);
  }

  get mode(): string {
    return this.settings.driver || "direct";
  }

  private async load(): Promise<LoadedPlugin> {
    if (this.loaded) return this.loaded;
    (globalThis as any).chrome = shim.chrome;
    const directory = pluginDir(this.settings);
    const pub = await import(
      pathToFileURL(path.join(directory, "lib/publish.js")).href
    );
    const cdp = await import(
      pathToFileURL(path.join(directory, "lib/cdp.js")).href
    );
    this.loaded = {
      shim,
      pub: pub.default ?? pub,
      cdp: cdp.default ?? cdp,
    };
    return this.loaded;
  }

  private run<T>(fn: () => Promise<T>): Promise<T> {
    return shim.withBrowser(this.settings, fn);
  }

  async ensure(): Promise<void> {
    if (this.mode === "plugin") {
      await this.bridge.ensureBridge();
      return;
    }
    await this.run(async () => {
      await this.load();
      await shim.launchChrome();
    });
  }

  async busy(): Promise<boolean> {
    if (this.mode !== "plugin") return false;
    const job = await this.bridge.panel("job", [], 30000);
    return Boolean(job && job.running);
  }

  async evaluate(
    tabId: number,
    expression: string,
  ): Promise<any> {
    if (this.mode === "plugin")
      return this.bridge.evaluate(tabId, expression);
    return this.run(async () => {
      const loaded = await this.load();
      return loaded.cdp.evaluate(tabId, expression);
    });
  }

  async click(tabId: number, expression: string): Promise<any> {
    if (this.mode === "plugin")
      return this.bridge.click(tabId, expression);
    return this.run(async () => {
      const loaded = await this.load();
      return loaded.cdp.click(tabId, expression);
    });
  }

  async withTab<T>(
    url: string,
    fn: (tabId: number) => Promise<T>,
    { wait = 8000 }: { wait?: number } = {},
  ): Promise<T> {
    if (this.mode === "plugin") {
      const override = Number(
        process.env.MAITIAN_BRIDGE_WAIT_MS,
      );
      const delay =
        Number.isFinite(override) && override >= 0
          ? override
          : wait;
      return this.bridge.withTab(url, fn, { wait: delay });
    }
    return this.run(async () => {
      await this.load();
      const tab = await (globalThis as any).chrome.tabs.create({
        url,
        active: false,
      });
      try {
        await sleep(wait);
        return await fn(tab.id);
      } finally {
        await (globalThis as any).chrome.tabs
          .remove(tab.id)
          .catch(() => {});
      }
    });
  }

  async runBatch(
    project: { dir: string; data: unknown },
    batch: string[],
    onState: (state: any) => void,
    onStall?: () => void,
  ): Promise<any[]> {
    if (this.mode === "plugin") {
      const started = await this.bridge.panel("startRaw", [
        project,
        batch,
        this.settings.rootPath,
      ]);
      if (!started || !started.ok)
        throw new Error(
          `助手没能开始：${
            started ? started.error : "没有响应"
          }`,
        );
      for (let misses = 0, warned = false; ; ) {
        const override = Number(
          process.env.MAITIAN_BRIDGE_POLL_MS,
        );
        await sleep(
          Number.isFinite(override) && override > 0
            ? override
            : 20000,
        );
        let job: any;
        try {
          job = await this.bridge.panel("job", [], 30000);
          misses = 0;
        } catch {
          misses++;
        }
        if (misses >= 6 && !warned) {
          warned = true;
          onStall?.();
        }
        if (!job) continue;
        const states = Array.isArray(job.states)
          ? job.states
          : Object.values(job.states || {});
        for (const state of states as any[])
          if (batch.includes(state.id)) onState(state);
        if (!job.running) return states as any[];
      }
    }
    return this.run(async () => {
      const loaded = await this.load();
      const available = batch.filter(
        (id) => loaded.pub.ADAPTERS?.[id],
      );
      const missing = batch.filter(
        (id) => !loaded.pub.ADAPTERS?.[id],
      );
      const gone = missing.map((id) => ({
        id,
        status: "异常",
        logs: [
          {
            kind: "err",
            msg: `发布助手不支持 ${id}，先升级助手`,
          },
        ],
      }));
      for (const state of gone) onState(state);
      if (!available.length) return gone;
      const states = await loaded.pub.run(project, {
        rootPath: this.settings.rootPath,
        platforms: available,
        onChange: (state: any) => onState(state),
        shouldStop: () => false,
      });
      return [...Object.values(states), ...gone];
    });
  }

  async adoptTabs(re: RegExp): Promise<number[]> {
    if (this.mode === "plugin")
      throw new Error(
        "插件方式不支持接管页面，请用专用 Chrome（driver: direct）",
      );
    return this.run(async () => {
      await this.load();
      return shim.adoptTargets(re);
    });
  }

  screenshot(tabId: number): Promise<Buffer> {
    if (this.mode === "plugin")
      return this.bridge.screenshot(tabId);
    return this.run(async () => {
      const loaded = await this.load();
      const result = await loaded.cdp.send(
        tabId,
        "Page.captureScreenshot",
        { format: "jpeg", quality: 70 },
      );
      return Buffer.from(result.data, "base64");
    });
  }

  async links(
    project: { dir: string; data: unknown },
    ids: string[],
  ): Promise<Record<string, any>> {
    if (this.mode === "plugin") {
      const result = await this.bridge.panel(
        "links",
        [project, ids],
        600000,
      );
      if (!result || !result.ok)
        throw new Error(
          result ? result.error : "没有响应",
        );
      return result.result;
    }
    return this.run(async () => {
      const loaded = await this.load();
      return loaded.pub.collectLinks(project, ids, {});
    });
  }

  async checkLogin(
    ids: string[],
  ): Promise<Record<string, { ok: boolean; reason?: string }>> {
    if (this.mode === "plugin") {
      const result = await this.bridge.panel(
        "checkLogin",
        [ids],
        120000,
      );
      return result && result.ok ? result.result : {};
    }
    return this.run(async () => {
      const loaded = await this.load();
      const result: Record<
        string,
        { ok: boolean; reason?: string }
      > = {};
      const available = ids.filter(
        (id) => loaded.pub.ADAPTERS?.[id],
      );
      const missing = ids.filter(
        (id) => !loaded.pub.ADAPTERS?.[id],
      );
      if (available.length) {
        const checked = await loaded.pub.preflight(available, {
          keepTabs: false,
        });
        Object.assign(result, checked);
      }
      for (const id of missing)
        result[id] = {
          ok: false,
          reason: `发布助手不支持 ${id}，先升级助手`,
        };
      return result;
    });
  }

  async openForLogin(urls: string[]): Promise<void> {
    await shim.withBrowser(this.settings, async () => {
      await shim.launchChrome({ foreground: true });
      for (const url of urls)
        await (globalThis as any).chrome.tabs.create({
          url,
          active: true,
        });
    });
  }

  async openTrafficLogin(target: {
    chromePort?: number;
    chromeProfile?: string;
    accountId?: string;
  }): Promise<void> {
    if (this.mode === "plugin")
      throw new Error(
        "账号流量登录要用 direct 驱动方式，插件方式不支持多账号浏览器",
      );
    const settings = {
      ...this.settings,
      chromePort: target.chromePort,
      chromeProfile: target.chromeProfile,
    } as PublishSettings;
    await shim.withBrowser(settings, async () => {
      await shim.launchChrome({ foreground: true });
      await (globalThis as any).chrome.tabs.create({
        url: "https://member.bilibili.com/",
        active: true,
      });
    });
  }

  close(): void {
    shim.closeConnection();
  }

  async withTrafficBrowser<T>(
    target: {
      chromePort?: number;
      chromeProfile?: string;
      accountId?: string;
    },
    fn: (scoped: PublishDriver) => Promise<T>,
  ): Promise<T> {
    if (this.mode === "plugin") {
      if (target.accountId && target.accountId !== "default")
        throw new Error("B站多账号要用 direct 驱动方式");
      await this.ensure();
      return fn(this);
    }
    const settings = {
      ...this.settings,
      chromePort: target.chromePort,
      chromeProfile: target.chromeProfile,
    } as PublishSettings;
    return shim.withBrowser(settings, async () => {
      const scoped = new PublishDriver(settings);
      await scoped.ensure();
      return fn(scoped);
    });
  }
}
