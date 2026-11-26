import { useEffect, useState } from "react";
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  CodeIcon,
  DownloadSimpleIcon,
  ImageIcon,
  FilmStripIcon,
} from "@phosphor-icons/react";
import { api, type DataXCall, type MediaAsset } from "../api";
import {
  Button,
  Select,
  formatDate,
  formatMoney,
  formatNumber,
  PLATFORM_LABELS,
} from "../components/ui";
import {
  EmptyState,
  FilterTabs,
  IconButton,
  MetricStrip,
  Notice,
  Panel,
  SearchBox,
} from "../components/WorkspaceUi";

export function ArchivePage() {
  const [tab, setTab] = useState("calls"),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState(""),
    [calls, setCalls] = useState<DataXCall[]>([]),
    [media, setMedia] = useState<MediaAsset[]>([]);
  const [spend, setSpend] = useState<{
    totalUsd: number;
    byCapability: Array<{ capability: string; calls: number; usd: number }>;
  } | null>(null);
  const [page, setPage] = useState(0),
    [refresh, setRefresh] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [call, setCall] = useState<DataXCall | null>(null),
    [preview, setPreview] = useState<MediaAsset | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = setTimeout(() => {
      void Promise.all([
        api.calls({ q: query || undefined, limit: 20, offset: page * 20 }),
        api.media(200),
        api.spend(),
      ])
        .then(([a, m, s]) => {
          if (active) {
            setCalls(a.items);
            setMedia(m.items);
            setSpend(s);
            setError("");
          }
        })
        .catch((reason: Error) => {
          if (active) setError(reason.message);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page, refresh]);
  const filteredCalls = calls.filter(
      (item) => !status || item.status === status,
    ),
    filteredMedia = media.filter((item) =>
      [item.platform, item.postId, item.kind]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  const file = (asset: MediaAsset) =>
    "/api/archive/media/" + asset.id + "/file";
  const statusLabel = (value: string) =>
    ({ ok: "成功", error: "失败", running: "执行中" })[value] || value;
  const exportCalls = () => {
    const rows = [
      ["能力", "状态", "费用 USD", "耗时 ms", "时间"],
      ...filteredCalls.map((item) => [
        item.capability,
        statusLabel(item.status),
        String(item.amountUsd),
        String(item.durationMs ?? ""),
        item.startedAt,
      ]),
    ];
    const text =
      "\uFEFF" +
      rows
        .map((row) =>
          row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(","),
        )
        .join("\n");
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "调用记录.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <MetricStrip
        items={[
          {
            label: "当日账单费用",
            value: formatMoney(spend?.totalUsd ?? 0),
            note: "全部画像 · UTC 账单日",
          },
          { label: "本页调用", value: calls.length, note: "每页 20 条" },
          { label: "近期存档媒体", value: media.length, note: "最近 200 条" },
        ]}
      />
      <div className="workspace-toolbar">
        <FilterTabs
          value={tab}
          onChange={(value) => {
            setTab(value);
            setQuery("");
            setPage(0);
          }}
          items={[
            { id: "calls", label: "调用记录" },
            { id: "media", label: "媒体素材" },
            { id: "spend", label: "费用明细" },
          ]}
        />
        <div className="ui-actions">
          <IconButton
            label="刷新存档"
            onClick={() => setRefresh((value) => value + 1)}
          >
            <ArrowsClockwiseIcon
              size={17}
              className={loading ? "is-spinning" : ""}
            />
          </IconButton>
          {tab === "calls" ? (
            <Button
              size="sm"
              onClick={exportCalls}
              disabled={!filteredCalls.length}
            >
              <DownloadSimpleIcon size={15} />
              导出本页
            </Button>
          ) : null}
        </div>
      </div>
      {tab !== "spend" ? (
        <div className="workspace-toolbar">
          <div className="workspace-filters">
            <SearchBox
              value={query}
              onChange={(value) => {
                setQuery(value);
                setPage(0);
              }}
              placeholder={
                tab === "calls"
                  ? "搜索能力名称或请求参数"
                  : "搜索平台、内容 ID 或类型"
              }
            />
            {tab === "calls" ? (
              <Select
                aria-label="调用状态"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">全部状态</option>
                <option value="ok">成功</option>
                <option value="error">失败</option>
                <option value="running">执行中</option>
              </Select>
            ) : null}
          </div>
          <span className="workspace-context-label">全部画像的共享存档</span>
        </div>
      ) : null}
      {loading ? (
        <div className="ui-table-loading" role="status">
          加载存档记录…
        </div>
      ) : tab === "calls" ? (
        filteredCalls.length ? (
          <>
            <div className="ui-table-wrap">
              <table className="ui-table archive-table">
                <thead>
                  <tr>
                    <th>数据能力</th>
                    <th>状态</th>
                    <th>费用</th>
                    <th>耗时</th>
                    <th>调用时间</th>
                    <th>详情</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCalls.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="archive-capability">
                          {item.capability.split(".").slice(1).join(" / ")}
                        </div>
                        <small className="ui-muted">
                          {PLATFORM_LABELS[item.capability.split(".")[0]!] ||
                            item.capability.split(".")[0]}
                        </small>
                      </td>
                      <td>
                        <span className={"call-status status-" + item.status}>
                          {statusLabel(item.status)}
                        </span>
                      </td>
                      <td className="ui-nowrap">
                        {formatMoney(item.amountUsd)}
                      </td>
                      <td className="ui-muted">{item.durationMs ?? "—"} ms</td>
                      <td className="ui-nowrap ui-muted">
                        {formatDate(item.startedAt)}
                      </td>
                      <td>
                        <IconButton
                          label={"查看调用：" + item.capability}
                          onClick={() => setCall(item)}
                        >
                          <CodeIcon size={17} />
                        </IconButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="workspace-pagination">
              <span>
                第 {page + 1} 页 · {filteredCalls.length} 条调用
              </span>
              <div className="ui-actions">
                <Button
                  size="sm"
                  disabled={page === 0}
                  onClick={() => setPage((value) => value - 1)}
                >
                  上一页
                </Button>
                <Button
                  size="sm"
                  disabled={calls.length < 20}
                  onClick={() => setPage((value) => value + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </>
        ) : (
          <EmptyState
            title="没有匹配的调用记录"
            description="调整关键词或状态筛选后重试。"
          />
        )
      ) : tab === "media" ? (
        filteredMedia.length ? (
          <div className="content-grid media-grid">
            {filteredMedia.map((asset) => (
              <article className="media-card" key={asset.id}>
                <button
                  className="media-preview-trigger"
                  onClick={() => setPreview(asset)}
                  aria-label={"预览素材：" + asset.postId}
                >
                  {asset.kind === "video" ? (
                    <div className="media-video-placeholder">
                      <FilmStripIcon size={32} />
                    </div>
                  ) : (
                    <img loading="lazy" src={file(asset)} alt={asset.postId} />
                  )}
                  <span>
                    {asset.kind === "video" ? (
                      <FilmStripIcon size={13} />
                    ) : (
                      <ImageIcon size={13} />
                    )}{" "}
                    {asset.kind === "video" ? "视频" : "图片"}
                  </span>
                </button>
                <div className="media-card-body">
                  <strong>
                    {PLATFORM_LABELS[asset.platform] || asset.platform} ·{" "}
                    {asset.postId}
                  </strong>
                  <div>
                    <span>
                      {formatNumber(Math.round(asset.bytes / 1024))} KB
                    </span>
                    <time>{formatDate(asset.downloadedAt)}</time>
                  </div>
                  <footer>
                    <button
                      className="ui-text-button"
                      onClick={() => setPreview(asset)}
                    >
                      预览素材
                    </button>
                    <a
                      href={file(asset)}
                      target="_blank"
                      rel="noreferrer"
                      download
                      className="ui-icon-button"
                      aria-label={"下载素材：" + asset.postId}
                    >
                      <DownloadSimpleIcon size={16} />
                    </a>
                  </footer>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="暂无存档素材"
            description="在内容详情中存档图片或视频后，可在这里统一查看。"
          />
        )
      ) : (
        <div className="ui-table-wrap">
          <table className="ui-table">
            <thead>
              <tr>
                <th>数据能力</th>
                <th>调用次数</th>
                <th>账单费用</th>
              </tr>
            </thead>
            <tbody>
              {spend?.byCapability.map((row) => (
                <tr key={row.capability}>
                  <td>{row.capability}</td>
                  <td>{row.calls}</td>
                  <td>{formatMoney(row.usd)}</td>
                </tr>
              ))}
              {!spend?.byCapability.length ? (
                <tr>
                  <td colSpan={3}>
                    <EmptyState title="当日没有账单记录" />
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {call ? (
        <Panel
          title="调用详情"
          description={call.capability}
          wide
          onClose={() => setCall(null)}
        >
          <MetricStrip
            items={[
              { label: "状态", value: statusLabel(call.status) },
              { label: "费用", value: formatMoney(call.amountUsd) },
              { label: "耗时", value: (call.durationMs ?? 0) + " ms" },
            ]}
          />
          <h3 className="ui-detail-heading">请求参数</h3>
          <pre className="ui-json-view">
            {JSON.stringify(call.params, null, 2)}
          </pre>
          <h3 className="ui-detail-heading">响应内容</h3>
          <pre className="ui-json-view">
            {JSON.stringify(call.response, null, 2)?.slice(0, 50000) ||
              "暂无响应内容"}
          </pre>
          <div className="ui-form-footer">
            {call.responsePath ? (
              <a
                className="btn"
                href={"/api/archive/calls/" + call.id + "/raw"}
                target="_blank"
                rel="noreferrer"
              >
                <ArrowSquareOutIcon size={15} />
                完整原始响应
              </a>
            ) : null}
            <Button onClick={() => setCall(null)}>关闭</Button>
          </div>
        </Panel>
      ) : null}
      {preview ? (
        <Panel
          title="素材预览"
          description={
            PLATFORM_LABELS[preview.platform] + " · " + preview.postId
          }
          wide
          onClose={() => setPreview(null)}
        >
          <div className="archive-media-preview">
            {preview.kind === "video" ? (
              <video src={file(preview)} controls preload="metadata" />
            ) : (
              <img src={file(preview)} alt={preview.postId} />
            )}
          </div>
          <div className="ui-form-footer">
            <span className="ui-muted">
              {formatNumber(Math.round(preview.bytes / 1024))} KB ·{" "}
              {preview.mime}
            </span>
            <a
              href={file(preview)}
              download
              target="_blank"
              rel="noreferrer"
              className="btn"
            >
              <DownloadSimpleIcon size={16} />
              下载素材
            </a>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
