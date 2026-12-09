export interface WebListenPlan {
  host: string;
  loopback6: boolean;
  open: boolean;
}

export function webListenPlan(web?: { host?: string } | null): WebListenPlan {
  const host = typeof web?.host === "string" ? web.host.trim() : "";
  const loopback =
    !host ||
    host === "127.0.0.1" ||
    host === "localhost" ||
    host === "::1";
  if (loopback) {
    return { host: "127.0.0.1", loopback6: true, open: false };
  }
  return { host, loopback6: false, open: true };
}

export function formatListenLog(
  plan: WebListenPlan,
  port: number,
  hasKey: boolean,
): string {
  const displayHost =
    plan.host === "0.0.0.0" || plan.host === "::"
      ? "127.0.0.1"
      : plan.host.includes(":")
        ? `[${plan.host}]`
        : plan.host;
  const browse = `http://${displayHost}:${port}/`;
  const scope = plan.open
    ? `已监听 ${plan.host}，远程建议走隧道并配置访问口令`
    : "只在本机回环监听";
  const keyTip = hasKey ? "；访问口令存于 SQLite publish_settings，不写入日志" : "";
  return `麦田服务：${browse}（${scope}${keyTip}）`;
}

/**
 * 净化对外展示的看板 URL：剥离 `?key=`、hash、userinfo，并限制协议为 http/https。
 */
export function publicBoardUrl(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) return "";
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  parsed.searchParams.delete("key");
  parsed.hash = "";
  parsed.username = "";
  parsed.password = "";
  const pathname =
    parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  const qs = parsed.searchParams.toString();
  return `${parsed.origin}${pathname}${qs ? `?${qs}` : ""}`;
}

export function tunnelBoardUrl(raw: unknown): string {
  if (!raw) return "";
  try {
    const obj =
      typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : (raw as Record<string, unknown>);
    if (!obj || typeof obj !== "object") return "";
    return publicBoardUrl(obj.base ?? obj.url ?? "");
  } catch {
    return "";
  }
}
