import type { PublishSettings } from "./config.js";
import { tunnelBoardUrl } from "./tunnel-url.js";

const COLOR: Array<[RegExp, string]> = [
  [/^(✅|🎉)/, "green"],
  [/^(👉|⏰)/, "orange"],
  [/^❌/, "red"],
  [/^⚠️/, "yellow"],
  [/^🚀/, "blue"],
  [/^(📋|🔗)/, "wathet"],
  [/^🩺/, "turquoise"],
  [/^(📊|📈)/, "purple"],
  [/^🌐/, "indigo"],
];

const PLAT =
  /^(B站|小红书|抖音|视频号|快手|知乎|公众号|YouTube|X|Instagram|Threads)：([^（(\s]+)(?:[（(](.*)[)）])?\s*(https?:\/\/\S+)?\s*$/;

const STATE_COLOR = (state: string): string =>
  /已发布|已上线/.test(state)
    ? "green"
    : /已定时|已填好/.test(state)
      ? "blue"
      : /待你点发布/.test(state)
        ? "orange"
        : /异常|未登录|失败/.test(state)
          ? "red"
          : "grey";

const esc = (value: unknown): string =>
  String(value).replace(/[<>]/g, (character) =>
    character === "<" ? "&lt;" : "&gt;",
  );

const link = (value: string): string =>
  esc(value).replace(
    /https?:\/\/[^\s；;，,）)]+/g,
    (url) =>
      `[${url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 42)}${url.length > 50 ? "…" : ""}](${url})`,
  );

export function toCard(text: string, settings: PublishSettings) {
  const lines = String(text)
    .split("\n")
    .map((line) => line.trim());
  const head = lines.shift() || "麦田";
  const template =
    COLOR.find(([pattern]) => pattern.test(head))?.[1] ?? "blue";
  const [title = "", ...restHead] = head.split(
    /\s*[|｜]\s*(?=[^|｜]*$)/,
  );
  const elements: any[] = [];
  let buffer: string[] = [];
  let rows: RegExpMatchArray[] = [];
  const flushText = () => {
    if (buffer.length) {
      elements.push({
        tag: "markdown",
        content: buffer.map(link).join("\n"),
      });
      buffer = [];
    }
  };
  const flushRows = () => {
    if (!rows.length) return;
    elements.push({
      tag: "markdown",
      content: rows
        .map(([, platform, state, detail, url]) => {
          const status = state ?? "";
          return `**${platform}**　<font color='${STATE_COLOR(status)}'>${esc(status)}</font>${
            detail
              ? `　<font color='grey'>${esc(detail.length > 46 ? `${detail.slice(0, 46)}…` : detail)}</font>`
              : ""
          }${url ? `　[打开](${url})` : ""}`;
        })
        .join("\n"),
    });
    rows = [];
  };
  for (const line of lines) {
    if (!line) {
      flushText();
      flushRows();
      continue;
    }
    const match = line.match(PLAT);
    if (match) {
      flushText();
      rows.push(match);
    } else {
      flushRows();
      buffer.push(line);
    }
  }
  flushText();
  flushRows();
  if (!elements.length)
    elements.push({ tag: "markdown", content: link(head) });
  const url = tunnelBoardUrl(settings.tunnel);
  elements.push({ tag: "hr" });
  elements.push({
    tag: "note",
    elements: [
      {
        tag: "plain_text",
        content: `麦田 · ${new Date()
          .toLocaleString("zh-CN", {
            hour12: false,
            timeZone: "Asia/Shanghai",
          })
          .slice(5, 16)}`,
      },
    ],
  });
  if (url)
    elements.push({
      tag: "action",
      actions: [
        {
          tag: "button",
          text: { tag: "plain_text", content: "打开麦田" },
          type: "primary",
          url,
        },
      ],
    });
  return {
    config: { wide_screen_mode: true },
    header: {
      template,
      title: {
        tag: "plain_text",
        content: title.slice(0, 80),
      },
      ...(restHead.length
        ? {
            subtitle: {
              tag: "plain_text",
              content: restHead.join(" ").slice(0, 80),
            },
          }
        : {}),
    },
    elements,
  };
}

async function post(
  body: unknown,
  webhook: string,
): Promise<Record<string, any>> {
  const response = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const raw = await response.text().catch(() => "");
  let parsed: Record<string, any> | null = null;
  if (raw) {
    try {
      const value = JSON.parse(raw);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        parsed = value as Record<string, any>;
      }
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    return {
      ...(parsed ?? {}),
      code:
        parsed && typeof parsed.code === "number" && parsed.code !== 0
          ? parsed.code
          : response.status,
      msg:
        (parsed?.msg && String(parsed.msg)) ||
        `HTTP ${response.status}${raw ? `: ${raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140)}` : ""}`,
    };
  }
  if (!parsed) {
    return {
      code: -1,
      msg: raw
        ? `Webhook 返回非 JSON 响应：${raw.slice(0, 120)}`
        : "Webhook 返回空响应",
    };
  }
  return parsed;
}

export async function notify(
  settings: PublishSettings,
  text: string,
  { quiet = false }: { quiet?: boolean } = {},
): Promise<void> {
  if (!quiet) console.log(`[飞书] ${text.replace(/\n/g, " | ")}`);
  if (!settings.feishuWebhook) return;
  try {
    let result = await post(
      {
        msg_type: "interactive",
        card: toCard(text, settings),
      },
      settings.feishuWebhook,
    );
    if (result.code && result.code !== 0) {
      console.error("飞书卡片被拒，改发文字：", JSON.stringify(result));
      result = await post(
        { msg_type: "text", content: { text } },
        settings.feishuWebhook,
      );
    }
    if (result.code && result.code !== 0)
      console.error("飞书返回：", JSON.stringify(result));
  } catch (error) {
    console.error(
      "飞书通知失败：",
      error instanceof Error ? error.message : error,
    );
  }
}

export async function testFeishu(
  webhook: string,
  message?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!webhook) return { ok: false, error: "先填 webhook" };
  try {
    const result = await post(
      {
        msg_type: "text",
        content: {
          text:
            message?.trim() ||
            "麦田 · 集成测试 ✅\n这是一条从系统页发出的测试消息。",
        },
      },
      webhook,
    );
    if (
      result &&
      result.code !== undefined &&
      result.code !== 0
    )
      return {
        ok: false,
        error:
          (result.msg &&
            String(result.msg).slice(0, 200)) ||
          JSON.stringify(result).slice(0, 200),
      };
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
