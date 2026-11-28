/* eslint-disable @typescript-eslint/no-explicit-any */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import type { PublishSettings } from "./config.js";
import { pluginDir } from "./plugin.js";

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function extensionId(settings: PublishSettings): string {
  const configured = settings.extensionId;
  if (typeof configured === "string" && configured) return configured;
  return [...createHash("sha256")
    .update(path.resolve(pluginDir(settings)))
    .digest("hex")
    .slice(0, 32)]
    .map((character) =>
      String.fromCharCode(97 + parseInt(character, 16)),
    )
    .join("");
}

export function openSidePanel(settings: PublishSettings): void {
  const url = `chrome-extension://${extensionId(
    settings,
  )}/sidepanel.html`;
  if (process.platform === "darwin") {
    execFileSync(
      "open",
      ["-g", "-a", "Google Chrome", url],
      { stdio: "pipe" },
    );
    return;
  }
  if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", "chrome", url], {
      detached: true,
      stdio: "ignore",
    }).unref();
    return;
  }
  spawn("google-chrome", [url], {
    detached: true,
    stdio: "ignore",
  }).unref();
}

export class PublishBridge {
  constructor(private readonly settings: PublishSettings) {}

  private async call(
    command: Record<string, unknown>,
    timeout = 30000,
  ): Promise<any> {
    const response = await fetch(`${this.settings.bridge}/cmd`, {
      method: "POST",
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(timeout),
    });
    const result = (await response.json()) as any;
    if (!result.ok) throw new Error(result.error);
    return result.result;
  }

  private async ping(): Promise<boolean> {
    try {
      await this.call({ op: "ping" }, 8000);
      return true;
    } catch {
      return false;
    }
  }

  async ensureBridge(): Promise<void> {
    let listening = true;
    try {
      await fetch(this.settings.bridge, {
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      listening = false;
    }
    if (!listening) {
      spawn(
        process.execPath,
        ["tools/bridge-server.mjs"],
        {
          cwd: pluginDir(this.settings),
          detached: true,
          stdio: "ignore",
        },
      ).unref();
      await sleep(1500);
    }
    if (await this.ping()) return;
    openSidePanel(this.settings);
    for (let index = 0; index < 10; index++) {
      await sleep(2000);
      if (await this.ping()) return;
    }
    throw new Error(
      "开发桥没有响应：Chrome 里打开发布助手侧边栏，或检查开发桥是否启动",
    );
  }

  async evaluate(
    tabId: number,
    expression: string,
    timeout = 30000,
  ): Promise<any> {
    const result = await this.call(
      {
        op: "cdp",
        tabId,
        method: "Runtime.evaluate",
        timeout,
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true,
          userGesture: true,
        },
      },
      timeout + 5000,
    );
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    return result.result.value;
  }

  async click(tabId: number, expression: string): Promise<any> {
    return this.evaluate(
      tabId,
      `(()=>{const e=${expression};if(!e)return false;e.click();return true})()`,
    );
  }

  panel(
    name: string,
    args: unknown[] = [],
    timeout = 60000,
  ): Promise<any> {
    return this.call({ op: "panel", name, args }, timeout);
  }

  async withTab<T>(
    url: string,
    fn: (tabId: number) => Promise<T>,
    { wait = 8000 }: { wait?: number } = {},
  ): Promise<T> {
    const tabId = await this.call({ op: "open", url });
    try {
      await sleep(wait);
      return await fn(tabId);
    } finally {
      await this.call(
        { op: "close", tabIds: [tabId] },
        10000,
      ).catch(() => {});
    }
  }

  async screenshot(tabId: number): Promise<Buffer> {
    const result = await this.call({
      op: "cdp",
      tabId,
      method: "Page.captureScreenshot",
      params: { format: "jpeg", quality: 70 },
    });
    return Buffer.from(result.data, "base64");
  }
}
