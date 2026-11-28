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

const ROUTES: Partial<Record<Page, string>> = {
  traffic: "#/traffic",
  calendar: "#/calendar",
  convert: "#/convert",
  publishing: "#/archive",
  system: "#/system",
};

type OperationsStatusCode =
  | "ready"
  | "not_configured"
  | "demo_prepare_failed"
  | "worker_failed"
  | "stopped";

interface OperationsStatus {
  available: boolean;
  demo: boolean;
  code: OperationsStatusCode;
  message: string;
}

function OperationsUnavailable({
  status,
  onRetry,
}: {
  status: OperationsStatus;
  onRetry: () => void;
}) {
  const demo = status.demo;
  const notConfigured = status.code === "not_configured";

  return (
    <div className="operations-connect operations-unavailable">
      <Card
        title={demo ? "演示运营数据还没有准备好" : "发布与运营还没有接入"}
        note="新版情报、内容库和 Agent 不受影响，可以继续使用。"
      >
        {notConfigured ? (
          <>
            <p>
              「发布与运营」展示的是旧版发布中控的数据，使用独立的{" "}
              <code>config.json</code> 和 <code>data/hub.db</code>。当前没有找到发布配置，所以运营看板没有启动。
            </p>
            <ol className="operations-steps">
              <li>
                在项目根目录运行 <code>node src/init.mjs</code>，按向导配置发布目录、账号和网页口令。
              </li>
              <li>
                重启 <code>pnpm dev</code>。
              </li>
              <li>配置完成后，这里会显示原来的运营大屏、发布日历和复盘数据。</li>
            </ol>
            <p className="operations-hint">
              新版情报数据在 <code>data/maitian.db</code>；旧的发布数据在{" "}
              <code>data/hub.db</code>，两者是独立的。
            </p>
          </>
        ) : (
          <p>{status.message || "运营数据服务暂时不可用。"}</p>
        )}
        <div className="operations-actions">
          <Button onClick={onRetry}>重新检测</Button>
          {demo ? (
            <span className="ui-muted">
              当前是演示模式，请检查 demo/config.json 与 demo/hub.db。
            </span>
          ) : null}
        </div>
      </Card>
    </div>
  );
}

export function OriginalOperationsPage({ page }: { page: Page }) {
  const location = useLocation();
  const navigate = useNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<OperationsStatus | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [accessKey, setAccessKey] = useState("");
  const [widget, setWidget] = useState("");
  const kind = page === "board" ? "board" : page === "widget" ? "widget" : "pages";
  const view = new URLSearchParams(location.search).get("view");
  const route =
    page === "publishing" && view?.startsWith("#/ep/")
      ? view
      : ROUTES[page] ?? "";

  const connect = useCallback(async () => {
    setError("");
    setStatus(null);
    setReady(false);
    try {
      const value = await request<OperationsStatus>("/api/operations/status");
      setStatus(value);
      if (!value.available) return;
      await request("/api/operations/overview");
      setReady(true);
      setUnauthorized(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setUnauthorized(reason instanceof ApiError && reason.status === 401);
    }
  }, []);

  useEffect(() => {
    void connect();
  }, [connect]);

  useEffect(() => {
    if (!ready || kind !== "widget") return;
    let cancelled = false;
    void request<{ enabled: boolean; html: string }>(
      "/api/operations/widget-info",
    )
      .then((value) => {
        if (!cancelled) setWidget(value.html);
      })
      .catch((reason: Error) => {
        if (!cancelled) setError(reason.message);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, kind]);

  const source = useMemo(
    () =>
      buildOperationsDocument({
        template:
          kind === "board" ? board : kind === "widget" ? widget : pages,
        css,
        tokens,
        script: kind === "pages" ? script : "",
        route,
        origin: window.location.origin,
      }),
    [kind, widget, route],
  );

  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { type: "maitian:operations-route", view: route },
      window.location.origin,
    );
  }, [route]);

  useEffect(() => {
    const handler = (event: MessageEvent<unknown>) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== window.location.origin
      )
        return;
      const data = event.data;
      if (
        !data ||
        typeof data !== "object" ||
        !("type" in data) ||
        data.type !== "maitian:operations-route" ||
        !("page" in data) ||
        typeof data.page !== "string"
      )
        return;
      const next = NAV_ITEMS.find((item) => item.id === data.page)?.id;
      if (!next || !isOperationsPage(next)) return;
      const nextView =
        "view" in data && typeof data.view === "string" ? data.view : "";
      if (page === next && route === nextView) return;
      navigate(
        `/${next}${
          next === "publishing" && nextView.startsWith("#/ep/")
            ? `?view=${encodeURIComponent(nextView)}`
            : ""
        }`,
      );
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [page, route, navigate]);

  if (status && !status.available)
    return <OperationsUnavailable status={status} onRetry={() => void connect()} />;

  if (unauthorized)
    return (
      <div className="operations-connect">
        <Card title="连接发布运营台">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void request("/api/operations/session", {
                method: "POST",
                body: JSON.stringify({ key: accessKey }),
              })
                .then(() => {
                  setAccessKey("");
                  void connect();
                })
                .catch((reason: Error) => setError(reason.message));
            }}
          >
            <Field label="访问口令">
              <Input
                type="password"
                required
                value={accessKey}
                onChange={(event) => setAccessKey(event.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary">
              连接
            </Button>
          </form>
          {error ? <div className="error-box">{error}</div> : null}
        </Card>
      </div>
    );

  if (error)
    return (
      <div className="operations-connect operations-unavailable">
        <Card title="运营数据加载失败">
          <div className="error-box">{error}</div>
          <div className="operations-actions">
            <Button onClick={() => void connect()}>重新检测</Button>
          </div>
        </Card>
      </div>
    );

  if (!ready || (kind === "widget" && !widget))
    return (
      <div className="operations-loading" role="status">
        正在加载运营数据…
      </div>
    );

  return (
    <iframe
      ref={frame}
      className="operations-frame"
      title={
        NAV_ITEMS.find((item) => item.id === page)?.label ?? "运营数据台"
      }
      srcDoc={source}
      onLoad={() =>
        frame.current?.contentWindow?.postMessage(
          { type: "maitian:operations-route", view: route },
          window.location.origin,
        )
      }
    />
  );
}
