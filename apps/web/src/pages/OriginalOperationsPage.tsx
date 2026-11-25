import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import board from "../../../../src/web/board.html?raw";
import pages from "../../../../src/web/pages.html?raw";
import css from "../../../../src/web/mt.css?raw";
import tokens from "../../../../src/web/tokens.css?raw";
import script from "../../../../src/web/mt.js?raw";
import { ApiError, request } from "../api";
import { buildOperationsDocument } from "../operations-document";
import { NAV_ITEMS, isOperationsPage, type Page } from "../navigation";
import { Button, Card, Field, Input } from "../components/ui";

const ROUTES: Partial<Record<Page, string>> = { traffic: "#/traffic", calendar: "#/calendar", convert: "#/convert", publishing: "#/archive", system: "#/system" };

export function OriginalOperationsPage({ page }: { page: Page }) {
  const location = useLocation();
  const navigate = useNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [accessKey, setAccessKey] = useState("");
  const [widget, setWidget] = useState("");
  const kind = page === "board" ? "board" : page === "widget" ? "widget" : "pages";
  const view = new URLSearchParams(location.search).get("view");
  const route = page === "publishing" && view?.startsWith("#/ep/") ? view : ROUTES[page] ?? "";
  const connect = useCallback(() => {
    setError("");
    void request("/api/operations/overview").then(() => { setReady(true); setUnauthorized(false); }).catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : String(reason)); setUnauthorized(reason instanceof ApiError && reason.status === 401); });
  }, []);
  useEffect(connect, [connect]);
  useEffect(() => {
    if (!ready || kind !== "widget") return;
    let cancelled = false;
    void request<{ enabled: boolean; html: string }>("/api/operations/widget-info").then((value) => { if (!cancelled) setWidget(value.html); }).catch((reason: Error) => { if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, [ready, kind]);
  const source = useMemo(() => buildOperationsDocument({ template: kind === "board" ? board : kind === "widget" ? widget : pages, css, tokens, script: kind === "pages" ? script : "", route, origin: window.location.origin }), [kind, widget]);
  useEffect(() => { frame.current?.contentWindow?.postMessage({ type: "maitian:operations-route", view: route }, window.location.origin); }, [route]);
  useEffect(() => {
    const handler = (event: MessageEvent<unknown>) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || typeof data !== "object" || !("type" in data) || data.type !== "maitian:operations-route" || !("page" in data) || typeof data.page !== "string") return;
      const next = NAV_ITEMS.find((item) => item.id === data.page)?.id;
      if (!next || !isOperationsPage(next)) return;
      const nextView = "view" in data && typeof data.view === "string" ? data.view : "";
      if (page === next && route === nextView) return;
      navigate(`/${next}${next === "publishing" && nextView.startsWith("#/ep/") ? `?view=${encodeURIComponent(nextView)}` : ""}`);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [page, route, navigate]);
  if (unauthorized) return <div className="operations-connect"><Card title="连接发布工作台"><form onSubmit={(event) => { event.preventDefault(); void request("/api/operations/session", { method: "POST", body: JSON.stringify({ key: accessKey }) }).then(() => { setAccessKey(""); connect(); }).catch((reason: Error) => setError(reason.message)); }}><Field label="访问口令"><Input type="password" required value={accessKey} onChange={(event) => setAccessKey(event.target.value)} /></Field><Button type="submit" variant="primary">连接</Button></form>{error ? <div className="error-box">{error}</div> : null}</Card></div>;
  if (error) return <div className="operations-connect error-box">{error}</div>;
  if (!ready || (kind === "widget" && !widget)) return <div className="operations-loading" role="status">加载中…</div>;
  return <iframe ref={frame} className="operations-frame" title={NAV_ITEMS.find((item) => item.id === page)?.label ?? "运营工作台"} srcDoc={source} onLoad={() => frame.current?.contentWindow?.postMessage({ type: "maitian:operations-route", view: route }, window.location.origin)} />;
}
