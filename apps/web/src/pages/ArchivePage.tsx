import { useEffect, useState } from "react";
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  CodeIcon,
  DownloadSimpleIcon,
  ImageIcon,
  FilmStripIcon,
  TrashIcon,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
  const [spendDay, setSpendDay] = useState("");
  const [mediaPage, setMediaPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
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
        api.calls({
          q: query || undefined,
          status: status || undefined,
          limit: 20,
          offset: page * 20,
        }),
        api.media(48, mediaPage * 48),
        api.spend(spendDay || undefined),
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
  }, [query, status, page, mediaPage, spendDay, refresh]);
  const removeCall = async (item: DataXCall) => {
    if (!window.confirm(`确定删除调用记录 #${item.id}（${item.capability}）？`))
      return;
    setBusy(true);
    try {
      await api.deleteCall(item.id);
      setCalls((prev) => prev.filter((row) => row.id !== item.id));
      if (call?.id === item.id) setCall(null);
      setNotice("已删除调用记录");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const cleanupOldCalls = async () => {
    if (!window.confirm("确定清理 30 天前的历史调用记录与原始 JSON 存档文件？"))
      return;
    setBusy(true);
    try {
      const res = await api.cleanupCalls(30);
      setNotice(
        res.removed > 0
          ? `已清理 ${res.removed} 条调用记录（移除 ${res.filesRemoved} 个 JSON 文件）`
          : "没有超过 30 天的历史调用记录",
      );
      setRefresh((v) => v + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const removeMedia = async (asset: MediaAsset) => {
    if (!window.confirm(`确定删除存档素材「${asset.postId}」及本地文件？`))
      return;
    setBusy(true);
    try {
      await api.deleteMedia(asset.id);
      setMedia((prev) => prev.filter((row) => row.id !== asset.id));
      if (preview?.id === asset.id) setPreview(null);
      setNotice("已删除存档素材");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const filteredCalls = calls,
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
      <Notice message={notice} onClose={() => setNotice("")} />
      <MetricStrip
        items={[
          {
            label: spendDay ? `${spendDay} 账单费用` : "当日账单费用",
            value: formatMoney(spend?.totalUsd ?? 0),
            note: "全部画像 · UTC 账单日",
          },
          { label: "本页调用", value: calls.length, note: "服务端筛选 · 每页 20 条" },
          { label: "本页媒体", value: media.length, note: "每页 48 条" },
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
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void cleanupOldCalls()}
              >
                <TrashIcon size={14} /> 清理 30 天前
              </Button>
              <Button
                size="sm"
                onClick={exportCalls}
                disabled={!filteredCalls.length}
              >
                <DownloadSimpleIcon size={15} />
                导出本页
              </Button>
            </>
          ) : null}
          {tab === "spend" ? (
            <div className="row" style={{ gap: 6 }}>
              <input
                type="date"
                aria-label="选择账单日期"
                className="ops-form-input"
                style={{ minHeight: 32, padding: "4px 10px", fontSize: 12.5, width: 150 }}
                value={spendDay}
                onChange={(e) => setSpendDay(e.target.value)}
              />
              {spendDay ? (
                <Button size="sm" variant="ghost" onClick={() => setSpendDay("")}>
                  今天
                </Button>
              ) : null}
            </div>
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
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(0);
                }}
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
            <Table variant="card" className="archive-table">
              <TableHeader>
                <TableRow>
                  <TableHead>数据能力</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead align="right">费用</TableHead>
                  <TableHead align="right">耗时</TableHead>
                  <TableHead>调用时间</TableHead>
                  <TableHead align="right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCalls.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="archive-capability">
                        {item.capability.split(".").slice(1).join(" / ")}
                      </div>
                      <small className="ui-muted">
                        {PLATFORM_LABELS[item.capability.split(".")[0]!] ||
                          item.capability.split(".")[0]}
                      </small>
                    </TableCell>
                    <TableCell>
                      <span className={"call-status status-" + item.status}>
                        {statusLabel(item.status)}
                      </span>
                    </TableCell>
                    <TableCell align="right" className="ui-nowrap">
                      {formatMoney(item.amountUsd)}
                    </TableCell>
                    <TableCell align="right" className="ui-muted">
                      {item.durationMs != null ? `${item.durationMs} ms` : "—"}
                    </TableCell>
                    <TableCell className="ui-nowrap ui-muted">
                      {formatDate(item.startedAt)}
                    </TableCell>
                    <TableCell align="right">
                      <div className="ui-actions" style={{ justifyContent: "flex-end" }}>
                        <IconButton
                          label={"查看调用：" + item.capability}
                          onClick={() => setCall(item)}
                        >
                          <CodeIcon size={17} />
                        </IconButton>
                        <IconButton
                          label={"删除调用：" + item.capability}
                          disabled={busy}
                          onClick={() => void removeCall(item)}
                        >
                          <TrashIcon size={15} />
                        </IconButton>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
          <>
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
                    <div className="ui-actions">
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
                      <IconButton
                        label={"删除素材：" + asset.postId}
                        disabled={busy}
                        onClick={() => void removeMedia(asset)}
                      >
                        <TrashIcon size={15} />
                      </IconButton>
                    </div>
                  </footer>
                </div>
              </article>
            ))}
          </div>
          {mediaPage > 0 || media.length >= 48 ? (
            <div className="workspace-pagination">
              <span>
                第 {mediaPage + 1} 页 · {filteredMedia.length} 个素材
              </span>
              <div className="ui-actions">
                <Button
                  size="sm"
                  disabled={mediaPage === 0}
                  onClick={() => setMediaPage((v) => v - 1)}
                >
                  上一页
                </Button>
                <Button
                  size="sm"
                  disabled={media.length < 48}
                  onClick={() => setMediaPage((v) => v + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          ) : null}
          </>
        ) : (
          <EmptyState
            title="暂无存档素材"
            description="在内容详情中存档图片或视频后，可在这里统一查看。"
          />
        )
      ) : (
        <Table variant="card">
          <TableHeader>
            <TableRow>
              <TableHead>数据能力</TableHead>
              <TableHead align="right">调用次数</TableHead>
              <TableHead align="right">账单费用</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {spend?.byCapability.map((row) => (
              <TableRow key={row.capability}>
                <TableCell className="font-medium">{row.capability}</TableCell>
                <TableCell align="right">{row.calls}</TableCell>
                <TableCell align="right">{formatMoney(row.usd)}</TableCell>
              </TableRow>
            ))}
            {!spend?.byCapability.length ? (
              <TableRow>
                <TableCell colSpan={3}>
                  <EmptyState title="当日没有账单记录" />
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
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
