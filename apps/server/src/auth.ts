import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { PublishWebSettings } from "@maitian/publish";

interface AccessConfig {
  team?: string;
  aud?: string;
  emails?: string[];
}

let cachedTeam = "";
let cachedKeys: Record<string, crypto.KeyObject> | null = null;
let cachedAt = 0;

function tokenEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readCookie(header: string | undefined, name: string): string {
  if (!header) return "";
  const match = header.match(
    new RegExp(`(?:^|;\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=([^;]+)`),
  );
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

function b64url(input: string): Buffer {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function fetchAccessCerts(
  team: string,
  force = false,
): Promise<Record<string, crypto.KeyObject>> {
  if (
    cachedKeys &&
    cachedTeam === team &&
    !force &&
    Date.now() - cachedAt < 3600e3
  ) {
    return cachedKeys;
  }
  const response = await fetch(`https://${team}/cdn-cgi/access/certs`, {
    signal: AbortSignal.timeout(8000),
  });
  const body = (await response.json()) as {
    keys?: Array<crypto.JsonWebKey & { kid?: string }>;
  };
  cachedKeys = Object.fromEntries(
    (body.keys ?? [])
      .filter((key): key is crypto.JsonWebKey & { kid: string } =>
        Boolean(key.kid),
      )
      .map((key) => [
        key.kid,
        crypto.createPublicKey({ key, format: "jwk" }),
      ]),
  );
  cachedTeam = team;
  cachedAt = Date.now();
  return cachedKeys;
}

/**
 * Cloudflare Access RS256 JWT 验签（从旧 src/access.mjs 迁入）。
 */
export async function verifyCloudflareAccess(
  request: FastifyRequest,
  rawAccess: Record<string, unknown> | undefined,
): Promise<string | null> {
  if (!rawAccess) return null;
  const cfg = rawAccess as AccessConfig;
  if (!cfg.team || !cfg.aud) return null;
  const headerToken = request.headers["cf-access-jwt-assertion"];
  const token =
    (typeof headerToken === "string" ? headerToken : "") ||
    readCookie(request.headers.cookie, "CF_Authorization");
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [h, p, s] = parts as [string, string, string];
    const head = JSON.parse(b64url(h).toString("utf8")) as {
      alg?: string;
      kid?: string;
    };
    const body = JSON.parse(b64url(p).toString("utf8")) as {
      aud?: string | string[];
      iss?: string;
      exp?: number;
      email?: string;
    };
    if (head.alg !== "RS256" || !head.kid) return null;
    let key = (await fetchAccessCerts(cfg.team))[head.kid];
    if (!key) key = (await fetchAccessCerts(cfg.team, true))[head.kid];
    if (!key) return null;
    if (!crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, b64url(s)))
      return null;
    const aud = Array.isArray(body.aud) ? body.aud : body.aud ? [body.aud] : [];
    if (
      !aud.includes(cfg.aud) ||
      body.iss !== `https://${cfg.team}` ||
      !((body.exp ?? 0) * 1000 > Date.now())
    ) {
      return null;
    }
    if (Array.isArray(cfg.emails) && cfg.emails.length) {
      const allowed = cfg.emails.map((email) => email.toLowerCase());
      if (!allowed.includes(String(body.email ?? "").toLowerCase()))
        return null;
    }
    return body.email || "access";
  } catch {
    return null;
  }
}

export function isLoopbackRequest(request: FastifyRequest): boolean {
  if (
    request.headers["x-forwarded-for"] ||
    request.headers["cf-connecting-ip"]
  ) {
    return false;
  }
  const ip = request.ip || request.socket.remoteAddress || "";
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip === "localhost"
  );
}

export function isSameOriginWrite(
  request: FastifyRequest,
  rejectSameSite = false,
): boolean {
  const fetchSite = String(request.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  if (rejectSameSite && fetchSite === "same-site") return false;
  const origin = request.headers.origin;
  if (!origin || typeof origin !== "string") return true;
  const host = request.headers.host;
  if (!host) return false;
  const xfProto = String(request.headers["x-forwarded-proto"] ?? "")
    .split(",")[0]
    ?.trim();
  const cfVisitor = String(request.headers["cf-visitor"] ?? "");
  const proto =
    xfProto ||
    ((request.socket as { encrypted?: boolean }).encrypted ||
    /https/i.test(cfVisitor)
      ? "https"
      : "http");
  return origin === `${proto}://${host}`;
}

export function hasAuthConfigured(web: PublishWebSettings | undefined): boolean {
  const key = web?.key?.trim() ?? "";
  const access = web?.access as AccessConfig | undefined;
  return Boolean(key || (access?.team && access?.aud));
}

export function isPublicBypassPath(pathname: string): boolean {
  return (
    pathname === "/api/health" ||
    pathname === "/api/publish/widget" ||
    pathname === "/api/publish/widget/code" ||
    pathname === "/api/publish/widget/img" ||
    pathname === "/mcp" ||
    pathname === "/manifest.webmanifest" ||
    /^\/brand\//.test(pathname)
  );
}

export async function isRequestAuthorized(
  request: FastifyRequest,
  web: PublishWebSettings | undefined,
): Promise<{ ok: boolean; viaQueryKey?: string }> {
  const key = web?.key?.trim() ?? "";
  if (key) {
    const cookieKey = readCookie(request.headers.cookie, "mt_key");
    if (tokenEqual(cookieKey, key)) return { ok: true };
    const headerKey = request.headers["x-maitian-key"];
    if (typeof headerKey === "string" && tokenEqual(headerKey, key))
      return { ok: true };
    const url = new URL(request.url, "http://127.0.0.1");
    const queryKey = url.searchParams.get("key") ?? "";
    if (queryKey && tokenEqual(queryKey, key))
      return { ok: true, viaQueryKey: queryKey };
  }
  const email = await verifyCloudflareAccess(request, web?.access);
  if (email) return { ok: true };
  return { ok: false };
}

export function sendUnauthorized(
  request: FastifyRequest,
  reply: FastifyReply,
  message = "需要访问口令",
) {
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname.startsWith("/api/")) {
    return reply.status(401).send({ error: message, message });
  }
  return reply
    .status(401)
    .type("text/html; charset=utf-8")
    .send(
      `<!doctype html><meta charset="utf-8"><title>麦田 · 需要口令</title><style>body{font-family:system-ui,sans-serif;background:#f5f5f7;color:#1d1d1f;display:grid;place-items:center;min-height:100vh;margin:0}main{background:#fff;padding:28px 32px;border-radius:20px;box-shadow:0 6px 20px rgba(0,0,0,.06);max-width:420px;width:90%}input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d2d2d7;border-radius:10px;font:inherit;margin:12px 0}button{background:#0071e3;color:#fff;border:0;padding:10px 16px;border-radius:10px;font:inherit;cursor:pointer;width:100%}</style><main><h2>麦田需要访问口令</h2><p>${message}</p><form method="get" action="/"><input type="password" name="key" placeholder="输入 web.key 访问口令" autofocus required><button type="submit">进入麦田</button></form></main>`,
    );
}
