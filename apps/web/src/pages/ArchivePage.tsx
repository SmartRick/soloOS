import { Fragment, useEffect, useState } from "react";
import { api, type DataXCall, type MediaAsset } from "../api";
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHead,
  formatDate,
  formatMoney,
  formatNumber,
} from "../components/ui";

export function ArchivePage() {
  const [tab, setTab] = useState<"calls" | "media" | "spend">("calls");
  const [calls, setCalls] = useState<DataXCall[]>([]);
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [spend, setSpend] = useState<{ totalUsd: number; byCapability: Array<{ capability: string; calls: number; usd: number }> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  const load = () => {
    Promise.all([api.calls({ limit: 100, q: query || undefined }), api.media(100), api.spend()])
      .then(([callResult, mediaResult, spendResult]) => {
        setCalls(callResult.items);
        setMedia(mediaResult.items);
        setSpend(spendResult);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(load, []);

  return (
    <>
      <PageHead
        title="数据存档"
        description="所有 DataXAPI 调用、请求参数、响应和下载的媒体都会留存。Agent 可以查这些历史数据，避免重复花钱。"
        actions={
          <div className="row">
            <input
              className="input"
              placeholder="搜索能力名 / 参数"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              style={{ width: 220 }}
            />
            <Button size="sm" onClick={load}>
              搜索
            </Button>
          </div>
        }
      />
      {error ? <div className="error-box">{error}</div> : null}

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <Card>
          <div className="stat">
            <div className="val">{calls.length}</div>
            <div className="lab">最近调用</div>
            <div className="cap">只显示最近 100 条</div>
          </div>
        </Card>
        <Card>
          <div className="stat">
            <div className="val">{formatMoney(spend?.totalUsd ?? 0)}</div>
            <div className="lab">今日花费</div>
            <div className="cap">按能力拆分见「花费」</div>
          </div>
        </Card>
        <Card>
          <div className="stat">
            <div className="val">{media.length}</div>
            <div className="lab">已归档媒体</div>
            <div className="cap">视频 / 图片 / 封面</div>
          </div>
        </Card>
      </div>

      <div className="tabs">
        {(
          [
            ["calls", "调用记录"],
            ["media", "媒体存档"],
            ["spend", "花费"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "calls" ? (
        <Card>
          {calls.length === 0 ? (
            <Empty>还没有调用记录。</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>能力</th>
                  <th>状态</th>
                  <th>费用</th>
                  <th>耗时</th>
                  <th>时间</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {calls.map((call) => (
                  <Fragment key={call.id}>
                    <tr>
                      <td className="mono">{call.capability}</td>
                      <td>
                        <Badge tone={call.status === "ok" ? "good" : call.status === "error" ? "crit" : "warn"}>
                          {call.status}
                        </Badge>
                      </td>
                      <td>{formatMoney(call.amountUsd)}</td>
                      <td className="faint">{call.durationMs != null ? `${call.durationMs} ms` : "—"}</td>
                      <td className="faint">{formatDate(call.startedAt)}</td>
                      <td>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpanded(expanded === call.id ? null : call.id)}
                        >
                          {expanded === call.id ? "收起" : "详情"}
                        </Button>
                      </td>
                    </tr>
                    {expanded === call.id ? (
                      <tr>
                        <td colSpan={6}>
                          <div className="mono" style={{ whiteSpace: "pre-wrap", color: "var(--t2)" }}>
                            request_id: {call.requestId || "—"}
                            {"\n"}params: {JSON.stringify(call.params)}
                            {"\n"}archive: {call.responsePath || "—"}
                          </div>
                          {call.responsePath ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => window.open(`/api/archive/calls/${call.id}/raw`, "_blank")}
                            >
                              查看原始响应
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : null}

      {tab === "media" ? (
        <Card>
          {media.length === 0 ? (
            <Empty>还没有下载媒体的记录。</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>平台</th>
                  <th>内容 ID</th>
                  <th>类型</th>
                  <th>大小</th>
                  <th>下载时间</th>
                  <th>路径</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {media.map((asset) => (
                  <tr key={asset.id}>
                    <td>{asset.platform}</td>
                    <td className="mono">{asset.postId}</td>
                    <td>{asset.kind}</td>
                    <td>{formatNumber(asset.bytes)} B</td>
                    <td className="faint">{formatDate(asset.downloadedAt)}</td>
                    <td className="mono" style={{ maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {asset.path}
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => window.open(`/api/archive/media/${asset.id}/file`, "_blank")}
                      >
                        打开
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : null}

      {tab === "spend" ? (
        <Card>
          {!spend || spend.byCapability.length === 0 ? (
            <Empty>今天还没有花费。</Empty>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>能力</th>
                  <th>调用次数</th>
                  <th>花费</th>
                </tr>
              </thead>
              <tbody>
                {spend.byCapability.map((row) => (
                  <tr key={row.capability}>
                    <td className="mono">{row.capability}</td>
                    <td>{row.calls}</td>
                    <td>{formatMoney(row.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : null}
    </>
  );
}
