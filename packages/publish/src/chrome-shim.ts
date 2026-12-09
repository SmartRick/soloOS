/* eslint-disable @typescript-eslint/no-explicit-any */
// Direct-mode Chrome driver. This mirrors the legacy chrome-shim: the
// publishing helper expects a `chrome.*` API, so we expose the same surface
// over the DevTools protocol of a dedicated Chrome instance.
import { execFileSync, spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PublishSettings } from "./config.js";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const profileOf = (settings: Partial<PublishSettings>): string =>
  path.resolve(
    (settings.chromeProfile || "~/publish-hub/chrome-profile").replace(
      /^~(?=\/|$)/,
      os.homedir(),
    ),
  );

const CHROME_BIN =
  process.platform === "win32"
    ? [
        process.env.ProgramFiles,
        process.env["ProgramFiles(x86)"],
        process.env.LOCALAPPDATA,
        "C:\\Program Files",
      ]
        .filter((dir): dir is string => Boolean(dir))
        .map((dir) =>
          path.join(
            dir,
            "Google",
            "Chrome",
            "Application",
            "chrome.exe",
          ),
        )
        .find((file) => fs.existsSync(file)) || "chrome.exe"
    : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

interface TabEntry {
  targetId: string;
  sessionId?: string;
}

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

const owners = new Map<number, Connection>();
let nextTab = 1000;

class Connection {
  private ws: any = null;
  private seq = 0;
  private readonly waiting = new Map<number, Pending>();
  private readonly tabs = new Map<number, TabEntry>();
  private readonly byTarget = new Map<string, number>();
  private connecting: Promise<void> | null = null;

  constructor(
    private readonly port: number,
    private readonly profile: string,
  ) {}

  get chrome() {
    return this.api;
  }

  readonly api: any = {};

  async version(): Promise<any> {
    const response = await fetch(
      `http://127.0.0.1:${this.port}/json/version`,
      { signal: AbortSignal.timeout(2000), redirect: "error" },
    );
    if (!response.ok)
      throw new Error("专用 Chrome 的调试端口不可用");
    return response.json();
  }

  async launchChrome(
    { foreground = false }: { foreground?: boolean } = {},
  ): Promise<void> {
    try {
      await this.version();
    } catch {
      fs.mkdirSync(this.profile, { recursive: true });
      const args = [
        `--user-data-dir=${this.profile}`,
        `--remote-debugging-port=${this.port}`,
        "--remote-debugging-address=127.0.0.1",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-background-timer-throttling",
        "--window-size=1500,1000",
      ];
      const proc = spawn(CHROME_BIN, args, {
        detached: true,
        stdio: "ignore",
      });
      let launchError: Error | undefined;
      proc.on("error", (error) => {
        launchError = error;
      });
      proc.unref();
      for (let index = 0; index < 30; index++) {
        await sleep(500);
        if (launchError)
          throw new Error(
            `专用 Chrome 启动失败：${launchError.message}`,
          );
        try {
          await this.version();
          break;
        } catch {
          if (index === 29)
            throw new Error("专用 Chrome 没有启动起来");
        }
      }
    }
    if (foreground) {
      try {
        execFileSync("osascript", [
          "-e",
          `tell application "System Events" to set frontmost of (first process whose unix id is ${await this.pid()}) to true`,
        ]);
      } catch {
        // Foreground activation is best-effort and does not affect driving.
      }
    }
  }

  private async pid(): Promise<string> {
    return execFileSync("lsof", [
      "-ti",
      `tcp:${this.port}`,
      "-sTCP:LISTEN",
    ])
      .toString()
      .trim()
      .split("\n")[0] ?? "";
  }

  private connect(): Promise<void> {
    if (this.ws && this.ws.readyState === 1) return Promise.resolve();
    return (this.connecting ??= this.doConnect().finally(() => {
      this.connecting = null;
    }));
  }

  private async doConnect(): Promise<void> {
    await this.launchChrome();
    const version = await this.version();
    const endpoint = new URL(version.webSocketDebuggerUrl);
    if (
      endpoint.protocol !== "ws:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(
        endpoint.hostname,
      ) ||
      Number(endpoint.port) !== this.port ||
      endpoint.username ||
      endpoint.password ||
      !endpoint.pathname.startsWith("/devtools/browser/")
    )
      throw new Error("专用 Chrome 返回了无效的本地调试地址");
    const WebSocketCtor = (globalThis as any).WebSocket;
    const socket = new WebSocketCtor(endpoint);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () =>
        reject(new Error("连不上专用 Chrome 的调试端口"));
    });
    this.ws = socket;
    socket.onmessage = (event: any) => {
      const message = JSON.parse(event.data);
      if (message.id && this.waiting.has(message.id)) {
        const pending = this.waiting.get(message.id)!;
        this.waiting.delete(message.id);
        clearTimeout(pending.timer);
        message.error
          ? pending.reject(new Error(message.error.message))
          : pending.resolve(message.result);
        return;
      }
      if (
        message.method === "Page.javascriptDialogOpening" &&
        message.sessionId
      )
        this.raw(
          "Page.handleJavaScriptDialog",
          { accept: true },
          message.sessionId,
        ).catch(() => {});
      if (message.method === "Target.targetDestroyed") {
        const tab = this.byTarget.get(message.params.targetId);
        if (tab != null) {
          this.tabs.delete(tab);
          owners.delete(tab);
          this.byTarget.delete(message.params.targetId);
        }
      }
    };
    socket.onclose = () => {
      this.ws = null;
      for (const pending of this.waiting.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("专用 Chrome 断开了"));
      }
      this.waiting.clear();
      for (const id of this.tabs.keys()) owners.delete(id);
      this.tabs.clear();
      this.byTarget.clear();
    };
    await this.raw("Target.setDiscoverTargets", { discover: true });
  }

  private raw(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const pending: Pending = { resolve, reject };
      this.waiting.set(id, pending);
      try {
        this.ws.send(
          JSON.stringify({
            id,
            method,
            params,
            ...(sessionId ? { sessionId } : {}),
          }),
        );
      } catch (error) {
        this.waiting.delete(id);
        reject(error as Error);
        return;
      }
      pending.timer = setTimeout(() => {
        if (this.waiting.has(id)) {
          this.waiting.delete(id);
          reject(new Error(`${method} 超时`));
        }
      }, 180000);
      pending.timer.unref();
    });
  }

  private tabOf(id: number): TabEntry {
    const tab = this.tabs.get(id);
    if (!tab) throw new Error(`No tab with id: ${id}.`);
    return tab;
  }

  private async session(id: number): Promise<string> {
    const tab = this.tabOf(id);
    let sessionId = tab.sessionId;
    if (!sessionId) {
      sessionId = (
        await this.raw("Target.attachToTarget", {
          targetId: tab.targetId,
          flatten: true,
        })
      ).sessionId;
      tab.sessionId = sessionId;
      await this.raw("Page.enable", {}, sessionId).catch(() => {});
    }
    return sessionId!;
  }

  private registerTab(targetId: string): number {
    let id = this.byTarget.get(targetId);
    if (id == null) {
      id = nextTab++;
      this.tabs.set(id, { targetId });
      this.byTarget.set(targetId, id);
      owners.set(id, this);
    }
    return id;
  }

  async adoptTargets(re: RegExp): Promise<number[]> {
    await this.connect();
    const { targetInfos } = await this.raw("Target.getTargets");
    return targetInfos
      .filter(
        (target: any) =>
          target.type === "page" && re.test(target.url),
      )
      .map((target: any) => this.registerTab(target.targetId));
  }

  closeConnection(): void {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    for (const pending of this.waiting.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("专用 Chrome 连接已关闭"));
    }
    this.waiting.clear();
    for (const id of this.tabs.keys()) owners.delete(id);
    this.tabs.clear();
    this.byTarget.clear();
  }

  init() {
    const connection = this;
    const chromeApi = {
      runtime: { id: "publish-hub" },
      scripting: {
        executeScript: async () => {
          throw new Error("专用 Chrome 里不支持 scripting");
        },
      },
      tabs: {
        async create({ url, active = false }: any) {
          await connection.connect();
          const { targetId } = await connection.raw(
            "Target.createTarget",
            { url: url || "about:blank", background: !active },
          );
          const id = nextTab++;
          connection.tabs.set(id, { targetId });
          connection.byTarget.set(targetId, id);
          owners.set(id, connection);
          return { id, url, windowId: 1 };
        },
        async get(id: number) {
          await connection.connect();
          const { targetInfo } = await connection.raw(
            "Target.getTargetInfo",
            { targetId: connection.tabOf(id).targetId },
          );
          return {
            id,
            url: targetInfo.url,
            title: targetInfo.title,
            windowId: 1,
          };
        },
        async query() {
          return [];
        },
        async update(id: number, { active }: any = {}) {
          await connection.connect();
          if (active)
            await connection.raw("Target.activateTarget", {
              targetId: connection.tabOf(id).targetId,
            });
          return { id };
        },
        async remove(ids: number | number[]) {
          await connection.connect();
          for (const id of ([] as number[]).concat(ids)) {
            const tab = connection.tabs.get(id);
            if (!tab) continue;
            await connection.session(id).catch(() => {});
            await connection
              .raw("Target.closeTarget", { targetId: tab.targetId })
              .catch(() => {});
            connection.tabs.delete(id);
            connection.byTarget.delete(tab.targetId);
            owners.delete(id);
          }
        },
      },
      debugger: {
        onDetach: { addListener() {} },
        async attach({ tabId }: any) {
          await connection.connect();
          await connection.session(tabId);
        },
        async detach({ tabId }: { tabId?: number } = {}) {
          if (tabId == null) return;
          const tab = connection.tabs.get(tabId);
          if (!tab?.sessionId) return;
          await connection.raw("Target.detachFromTarget", {
            sessionId: tab.sessionId,
          });
          delete tab.sessionId;
        },
        async sendCommand(
          { tabId }: any,
          method: string,
          params: Record<string, unknown> = {},
        ) {
          await connection.connect();
          return connection.raw(
            method,
            params,
            await connection.session(tabId),
          );
        },
      },
    };
    this.api.chrome = chromeApi;
    this.api.launchChrome = (options: any) =>
      this.launchChrome(options);
    this.api.adoptTargets = (re: RegExp) => this.adoptTargets(re);
    this.api.closeConnection = () => this.closeConnection();
    return this.api;
  }
}

const connections = new Map<string, Connection>();
const context = new AsyncLocalStorage<Connection>();

function connectionFor(
  settings: Partial<PublishSettings>,
): Connection {
  const port = settings.chromePort || 9333;
  const profile = profileOf(settings);
  const key = `${port}\0${profile}`;
  let connection = connections.get(key);
  if (!connection) {
    const created = new Connection(port, profile);
    created.init();
    connections.set(key, created);
    connection = created;
  }
  return connection;
}

const current = (): Connection =>
  context.getStore() ?? connectionFor({});

export function withBrowser<T>(
  settings: Partial<PublishSettings>,
  fn: () => Promise<T>,
): Promise<T> {
  return context.run(connectionFor(settings), fn);
}

export async function launchChrome(
  options: { foreground?: boolean } = {},
): Promise<void> {
  await current().launchChrome(options);
}

export async function adoptTargets(re: RegExp): Promise<number[]> {
  return current().adoptTargets(re);
}

export function closeConnection(): void {
  for (const connection of connections.values())
    connection.closeConnection();
  connections.clear();
}

export const chrome: any = {
  runtime: { id: "publish-hub" },
  scripting: {
    executeScript: async () => {
      throw new Error("专用 Chrome 里不支持 scripting");
    },
  },
  tabs: {
    create: (opts: any) => current().chrome.chrome.tabs.create(opts),
    get: (id: number) => (owners.get(id) ?? current()).chrome.chrome.tabs.get(id),
    query: (opts: any) => current().chrome.chrome.tabs.query(opts),
    update: (id: number, opts?: any) =>
      (owners.get(id) ?? current()).chrome.chrome.tabs.update(id, opts),
    remove: async (ids: number | number[]) => {
      for (const id of ([] as number[]).concat(ids)) {
        const owner = owners.get(id);
        if (owner) await owner.chrome.chrome.tabs.remove(id);
      }
    },
  },
  debugger: {
    onDetach: { addListener() {} },
    attach: (target: { tabId?: number } = {}) =>
      ((target.tabId != null && owners.get(target.tabId)) || current()).chrome.chrome.debugger.attach(
        target,
      ),
    detach: async (target: { tabId?: number } = {}) => {
      if (target.tabId == null) return;
      const owner = owners.get(target.tabId);
      if (owner) await owner.chrome.chrome.debugger.detach(target);
    },
    sendCommand: (
      target: { tabId?: number } = {},
      method: string,
      params: Record<string, unknown> = {},
    ) =>
      ((target.tabId != null && owners.get(target.tabId)) || current()).chrome.chrome.debugger.sendCommand(
        target,
        method,
        params,
      ),
  },
};
