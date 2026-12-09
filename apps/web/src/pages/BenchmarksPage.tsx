import { useCallback, useEffect, useMemo, useState } from "react";
import type { Platform, Post } from "@maitian/shared";
import {
  PlusIcon,
  ArrowsClockwiseIcon,
  CheckSquareIcon,
  LinkSimpleIcon,
  PencilSimpleIcon,
  PauseIcon,
  PlayIcon,
  ArrowSquareOutIcon,
  TrashIcon,
  ArrowRightIcon,
} from "@phosphor-icons/react";
import {
  api,
  type Health,
  type BenchmarkWithAuthor,
  type BenchmarkDetailData,
} from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Button,
  Field,
  Input,
  Textarea,
  Select,
  formatNumber,
  formatDate,
  PLATFORM_LABELS,
} from "../components/ui";
import {
  ActionMenu,
  EmptyState,
  IconButton,
  MetricStrip,
  Notice,
  Panel,
  SearchBox,
  openExternal,
} from "../components/WorkspaceUi";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
} from "../components/ui/card";
import { FieldGroup } from "../components/ui/field";
import { ContentTile } from "../components/ContentTile";
import { ContentDetail } from "../components/ContentDetail";
import { MetricChart } from "../components/MetricChart";
import { PlatformLogo } from "../components/PlatformLogo";

function BenchmarkForm({
  item,
  onClose,
  onSaved,
}: {
  item?: BenchmarkWithAuthor;
  onClose: () => void;
  onSaved: (message?: string) => void;
}) {
  const { current } = usePersona();
  const [form, setForm] = useState({
    platform: item?.platform ?? "",
    url: item?.url ?? "",
    id: "",
    name: item?.name ?? "",
    tags: item?.tags.join("、") ?? "",
    note: item?.note ?? "",
    sync: true,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const submit = async () => {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const tags = form.tags
        .split(/[、,，]/)
        .map((v) => v.trim())
        .filter(Boolean);
      if (item) {
        await api.updateBenchmark(current.id, item.id, {
          name: form.name,
          tags,
          note: form.note,
        });
        onSaved();
      } else {
        const result = await api.addBenchmark(current.id, {
          platform: form.platform || undefined,
          url: form.url.trim() || undefined,
          id: form.id.trim() || undefined,
          name: form.name.trim() || undefined,
          tags,
          note: form.note,
          sync: form.sync,
        });
        onSaved(
          result.syncError
            ? "账号已添加，同步未完成：" + result.syncError
            : undefined,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={item ? "编辑对标账号" : "添加对标账号"}
      description={
        item ? undefined : "输入主页链接或分享文本，也可以使用平台账号 ID。"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FieldGroup>
          <Notice message={error} error />
          {item ? (
            <Field label="账号名称">
              <Input
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
          ) : (
            <>
              <Field label="平台">
                <Select
                  value={form.platform}
                  onChange={(e) =>
                    setForm({ ...form, platform: e.target.value as Platform })
                  }
                >
                  <option value="">从链接自动识别</option>
                  {Object.entries(PLATFORM_LABELS).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="主页链接 / 分享文本">
                <Textarea
                  autoFocus
                  rows={3}
                  maxLength={2000}
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder="粘贴小红书、抖音等平台的主页链接"
                />
              </Field>
              <Field
                label="平台账号 ID"
                hint="填写链接或账号 ID 中的任意一项即可"
              >
                <Input
                  maxLength={200}
                  value={form.id}
                  onChange={(e) => setForm({ ...form, id: e.target.value })}
                  placeholder="user_id / sec_uid"
                />
              </Field>
            </>
          )}
          <Field label="标签">
            <Input
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
              placeholder="同赛道、同量级、头部参考"
            />
          </Field>
          <Field label="关注原因">
            <Textarea
              rows={3}
              maxLength={500}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="值得关注的内容形式、选题或表达方式"
            />
          </Field>
          {!item ? (
            <label className="ui-checkbox-label">
              <input
                type="checkbox"
                checked={form.sync}
                onChange={(e) => setForm({ ...form, sync: e.target.checked })}
              />
              添加后同步账号资料与最近作品
            </label>
          ) : null}
          <div className="ui-form-footer">
            <Button disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={busy || (!item && !form.url.trim() && !form.id.trim())}
            >
              {busy ? "处理中…" : item ? "保存修改" : "添加账号"}
            </Button>
          </div>
        </FieldGroup>
      </form>
    </Panel>
  );
}
export function BenchmarksPage({
  health: _health,
  onNavigate: _onNavigate,
}: {
  health: Health | null;
  onNavigate: (page: Page) => void;
}) {
  const { current } = usePersona();
  const [items, setItems] = useState<BenchmarkWithAuthor[]>([]),
    [posts, setPosts] = useState<Post[]>([]),
    [loading, setLoading] = useState(true);
  const [query, setQuery] = useState(""),
    [platform, setPlatform] = useState(""),
    [sort, setSort] = useState("followers");
  const [editing, setEditing] = useState<
      BenchmarkWithAuthor | null | undefined
    >(undefined),
    [removing, setRemoving] = useState<BenchmarkWithAuthor | null>(null),
    [detail, setDetail] = useState<BenchmarkDetailData | null>(null),
    [opening, setOpening] = useState<number | null>(null);
  const [source, setSource] = useState<Post | null>(null),
    [busy, setBusy] = useState<number | string | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    if (!current) return;
    const [accounts, content] = await Promise.all([
      api.benchmarks(current.id),
      api.posts(current.id, { limit: 500 }),
    ]);
    setItems(accounts.items);
    setPosts(content.items);
  }, [current?.id]);
  useEffect(() => {
    void load()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }, [load]);
  const filtered = useMemo(
    () =>
      items
        .filter(
          (item) =>
            (!platform || item.platform === platform) &&
            [item.name, item.note, ...item.tags]
              .join(" ")
              .toLowerCase()
              .includes(query.toLowerCase()),
        )
        .sort((a, b) =>
          sort === "followers"
            ? (b.followers ?? 0) - (a.followers ?? 0)
            : b.postCount - a.postCount,
        ),
    [items, platform, query, sort],
  );
  const open = async (item: BenchmarkWithAuthor) => {
    if (!current) return;
    setOpening(item.id);
    setError("");
    try {
      setDetail(await api.benchmarkDetail(current.id, item.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(null);
    }
  };
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importTarget, setImportTarget] = useState<"benchmark" | "both">("benchmark");
  const [importBusy, setImportBusy] = useState(false);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const batchToggle = async (active: boolean) => {
    if (!current || !selectedIds.length) return;
    setBusy("all");
    setError("");
    try {
      await Promise.all(
        selectedIds.map((id) => api.updateBenchmark(current.id, id, { active })),
      );
      await load();
      setNotice(`已批量${active ? "恢复" : "暂停"} ${selectedIds.length} 个对标账号`);
      setSelectedIds([]);
      setSelectMode(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const batchRemove = async () => {
    if (!selectedIds.length) return;
    if (!window.confirm(`确定移除选中的 ${selectedIds.length} 个对标账号？（内容库已存作品会保留）`))
      return;
    setBusy("all");
    setError("");
    try {
      await Promise.all(selectedIds.map((id) => api.removeBenchmark(id)));
      await load();
      setNotice(`已批量移除 ${selectedIds.length} 个对标账号`);
      setSelectedIds([]);
      setSelectMode(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const submitImport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current || !importUrl.trim()) return;
    setImportBusy(true);
    setError("");
    try {
      const res = await api.importContent(current.id, {
        url: importUrl.trim(),
        target: importTarget,
      });
      setImportOpen(false);
      setImportUrl("");
      await load();
      setNotice(
        res.benchmark
          ? `已从链接导入对标账号「${res.benchmark.name}」${res.libraryItem ? "并收藏作品到内容库" : ""}`
          : "链接内容已导入",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setImportBusy(false);
    }
  };

  const sync = async (id?: number, asyncQueue = false) => {
    if (!current) return;
    setBusy(id ?? "all");
    setError("");
    try {
      if (asyncQueue) {
        if (id) await api.enqueueSyncBenchmark(current.id, id);
        else await api.enqueueRefreshBenchmarks(current.id);
        setNotice("同步任务已加入后台队列，可在「任务与调度」查看进度。");
        return;
      }
      if (id) await api.syncBenchmark(id);
      else {
        const result = await api.refreshBenchmarks(current.id);
        const failed = result.results.filter((row) => !row.ok).length;
        if (failed) setError(failed + " 个账号同步失败，可逐个重试");
      }
      await load();
      if (detail && (!id || detail.benchmark.id === id))
        setDetail(await api.benchmarkDetail(current.id, detail.benchmark.id));
      setNotice("账号数据已更新");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const toggle = async (item: BenchmarkWithAuthor) => {
    if (!current) return;
    try {
      await api.updateBenchmark(current.id, item.id, { active: !item.active });
      await load();
      setNotice(item.active ? "已暂停后续批量同步" : "已恢复跟踪");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(removing.id);
    try {
      await api.removeBenchmark(removing.id);
      setRemoving(null);
      await load();
      setNotice("已移除对标关系，内容库中的内容仍保留");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const actions = (item: BenchmarkWithAuthor) => [
    {
      label: "后台队列同步",
      icon: <ArrowsClockwiseIcon size={16} />,
      action: () => void sync(item.id, true),
    },
    {
      label: "编辑资料",
      icon: <PencilSimpleIcon size={16} />,
      action: () => setEditing(item),
    },
    {
      label: item.active ? "暂停跟踪" : "恢复跟踪",
      icon: item.active ? <PauseIcon size={16} /> : <PlayIcon size={16} />,
      action: () => void toggle(item),
    },
    {
      label: "打开主页",
      icon: <ArrowSquareOutIcon size={16} />,
      action: () => openExternal(item.url),
      disabled: !item.url,
    },
    {
      label: "移除账号",
      icon: <TrashIcon size={16} />,
      action: () => setRemoving(item),
      danger: true,
    },
  ];
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <MetricStrip
        items={[
          {
            label: "跟踪账号",
            value: items.filter((item) => item.active).length,
            note: "当前画像",
          },
          { label: "已采集作品", value: posts.length },
          {
            label: "覆盖平台",
            value: new Set(items.map((item) => item.platform)).size,
          },
        ]}
      />
      <div className="workspace-toolbar">
        <div className="workspace-filters">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="搜索账号、标签或备注"
          />
          <Select
            aria-label="账号平台"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
          >
            <option value="">全部平台</option>
            {[...new Set(items.map((item) => item.platform))].map((id) => (
              <option key={id} value={id}>
                {PLATFORM_LABELS[id]}
              </option>
            ))}
          </Select>
          <Select
            aria-label="账号排序"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="followers">粉丝最多</option>
            <option value="posts">作品最多</option>
          </Select>
        </div>
        <div className="ui-actions">
          <Button
            size="sm"
            variant={selectMode ? "primary" : "default"}
            disabled={!items.length}
            onClick={() => {
              setSelectMode((v) => !v);
              setSelectedIds([]);
            }}
          >
            <CheckSquareIcon size={15} />
            {selectMode ? "退出批量" : "批量"}
          </Button>
          <Button
            size="sm"
            disabled={!current}
            onClick={() => setImportOpen(true)}
          >
            <LinkSimpleIcon size={15} />
            链接导入
          </Button>
          <IconButton
            label="后台排队同步全部账号"
            disabled={busy !== null || !items.length}
            onClick={() => void sync(undefined, true)}
          >
            <ArrowsClockwiseIcon
              size={18}
              className={busy === "all" ? "is-spinning" : ""}
            />
          </IconButton>
          <Button
            variant="primary"
            onClick={() => setEditing(null)}
            disabled={!current}
          >
            <PlusIcon size={16} />
            添加账号
          </Button>
        </div>
      </div>
      {selectMode ? (
        <div
          className="workspace-subbar"
          style={{
            padding: "8px 14px",
            borderRadius: 12,
            background: "var(--accent-soft)",
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 550 }}>
            已选 {selectedIds.length} 个账号
          </span>
          <div className="ui-actions">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === filtered.length
                    ? []
                    : filtered.map((row) => row.id),
                )
              }
            >
              {selectedIds.length === filtered.length ? "取消全选" : "全选"}
            </Button>
            <Button
              size="sm"
              disabled={!selectedIds.length || busy !== null}
              onClick={() => void batchToggle(false)}
            >
              <PauseIcon size={14} /> 批量暂停
            </Button>
            <Button
              size="sm"
              disabled={!selectedIds.length || busy !== null}
              onClick={() => void batchToggle(true)}
            >
              <PlayIcon size={14} /> 批量恢复
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={!selectedIds.length || busy !== null}
              onClick={() => void batchRemove()}
            >
              <TrashIcon size={14} /> 批量移除
            </Button>
          </div>
        </div>
      ) : null}
      {loading ? (
        <div className="ui-table-loading" role="status">
          加载对标账号…
        </div>
      ) : !filtered.length ? (
        <EmptyState
          title={query ? "没有找到匹配账号" : "开始关注值得参考的创作者"}
          description="添加账号后，在这里浏览作品、观察数据，打开详情后可加入内容库。"
          action={
            <Button onClick={() => setEditing(null)}>添加第一个账号</Button>
          }
        />
      ) : (
        <div className="benchmark-list">
          {filtered.map((item) => {
            const content = posts.filter(
              (post) =>
                post.platform === item.platform &&
                post.authorId === item.authorId,
            );
            const average = content.length
              ? content.reduce(
                  (total, post) => total + (post.metrics.likes ?? 0),
                  0,
                ) / content.length
              : null;
            return (
              <Card
                className="benchmark-card"
                key={item.id}
                style={
                  selectMode && selectedIds.includes(item.id)
                    ? { outline: "2px solid var(--accent)" }
                    : undefined
                }
              >
                <CardHeader className="benchmark-card-head">
                  {selectMode ? (
                    <input
                      type="checkbox"
                      aria-label={`选择对标账号 ${item.name}`}
                      checked={selectedIds.includes(item.id)}
                      onChange={() => toggleSelect(item.id)}
                      style={{ width: 16, height: 16, accentColor: "var(--accent)", cursor: "pointer" }}
                    />
                  ) : null}
                  <button
                    className={"account-avatar tone-" + (item.id % 4)}
                    onClick={() => void open(item)}
                    aria-label={"查看账号：" + item.name}
                  >
                    {item.authorAvatar ? (
                      <img src={item.authorAvatar} alt={item.name} />
                    ) : (
                      item.name.slice(0, 1)
                    )}
                  </button>
                  <div className="benchmark-card-identity">
                    <button
                      className="account-name"
                      onClick={() => void open(item)}
                    >
                      {item.name || item.authorId}
                    </button>
                    <div className="ui-platform-label">
                      <PlatformLogo platform={item.platform} />
                      {PLATFORM_LABELS[item.platform]}
                      <span
                        className={
                          "tracking-status " + (item.active ? "" : "paused")
                        }
                      >
                        {item.active ? "跟踪中" : "已暂停"}
                      </span>
                    </div>
                  </div>
                  <IconButton
                    label={"同步：" + item.name}
                    disabled={busy !== null}
                    onClick={() => void sync(item.id)}
                  >
                    <ArrowsClockwiseIcon
                      size={17}
                      className={busy === item.id ? "is-spinning" : ""}
                    />
                  </IconButton>
                  <ActionMenu
                    label={"更多：" + item.name}
                    items={actions(item)}
                  />
                </CardHeader>
                <CardContent className="benchmark-card-body">
                  <div className="account-metrics">
                    <div>
                      <strong>
                        {formatNumber(item.followers ?? item.authorFollowers)}
                      </strong>
                      <span>粉丝</span>
                    </div>
                    <div>
                      <strong>{item.postCount}</strong>
                      <span>已采集作品</span>
                    </div>
                    <div>
                      <strong>{formatNumber(average)}</strong>
                      <span>平均点赞</span>
                    </div>
                  </div>
                  <div className="account-note">
                    {item.note || "尚未添加关注原因"}
                  </div>
                  <div className="ui-tags">
                    {item.tags.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                </CardContent>
                <CardFooter className="benchmark-card-footer">
                  <span>
                    同步于 {formatDate(item.lastPostsAt ?? item.lastProfileAt)}
                  </span>
                  <button
                    className="ui-text-button"
                    disabled={opening === item.id}
                    onClick={() => void open(item)}
                  >
                    {opening === item.id ? "加载中" : "查看作品"}
                    <ArrowRightIcon size={15} />
                  </button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}
      <div className="workspace-endnote">
        {filtered.length} 个账号 · 最近作品与指标来自已采集数据
      </div>
      {editing !== undefined ? (
        <BenchmarkForm
          item={editing ?? undefined}
          onClose={() => setEditing(undefined)}
          onSaved={(message) => {
            setEditing(undefined);
            void load();
            if (detail)
              void api
                .benchmarkDetail(current!.id, detail.benchmark.id)
                .then(setDetail);
            setNotice(message || "账号已保存");
          }}
        />
      ) : null}
      {removing ? (
        <Panel
          title="移除对标账号"
          description={removing.name}
          onClose={() => setRemoving(null)}
        >
          <p className="ui-body-copy">
            将移除当前画像与这个账号的对标关系，内容库中的内容会保留。
          </p>
          <div className="ui-form-footer">
            <Button onClick={() => setRemoving(null)}>取消</Button>
            <Button
              variant="danger"
              disabled={busy !== null}
              onClick={() => void remove()}
            >
              移除账号
            </Button>
          </div>
        </Panel>
      ) : null}
      {detail ? (
        <Panel
          title={detail.benchmark.name}
          description={
            PLATFORM_LABELS[detail.benchmark.platform] + " · 已采集作品"
          }
          wide
          onClose={() => setDetail(null)}
        >
          <MetricStrip
            items={[
              {
                label: "粉丝",
                value: formatNumber(detail.benchmark.followers),
              },
              { label: "作品", value: detail.stats.totalPosts },
              {
                label: "互动中位数",
                value: formatNumber(detail.stats.baseline),
              },
              { label: "高于基线 2 倍", value: detail.stats.outliers },
            ]}
          />
          <div className="detail-trend-grid benchmark-trend-grid">
            <div className="detail-trend-card">
              <h4>
                粉丝趋势 <small>按日快照</small>
              </h4>
              <MetricChart
                points={detail.trend.followers
                  .filter((row) => row.followers != null)
                  .map((row) => ({
                    label: row.day,
                    value: row.followers ?? 0,
                  }))}
                color="#0071e3"
                height={112}
                ariaLabel="粉丝趋势"
                empty="同步几次后才有粉丝趋势"
              />
            </div>
            <div className="detail-trend-card">
              <h4>
                作品互动中位数 <small>同账号纵向比较</small>
              </h4>
              <MetricChart
                points={detail.trend.engagement.map((row) => ({
                  label: row.day,
                  value: row.value,
                }))}
                color="#7b5cff"
                height={112}
                ariaLabel="作品互动趋势"
                empty="同步几次后才有作品趋势"
              />
            </div>
          </div>
          <div className="account-detail-note">{detail.benchmark.note}</div>
          <div className="ui-section-title">
            <h3>最近作品</h3>
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => void sync(detail.benchmark.id)}
            >
              <ArrowsClockwiseIcon size={15} />
              同步作品
            </Button>
          </div>
          {detail.posts.length ? (
            <div className="content-grid account-post-grid">
              {detail.posts.map((post) => (
                <ContentTile
                  key={post.postId}
                  post={post}
                  busy={busy === post.postId}
                  onOpen={() => setSource(post)}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title="暂未采集到作品"
              description="同步账号作品后将在这里展示。"
            />
          )}
        </Panel>
      ) : null}
      {importOpen ? (
        <Panel
          title="从作品或主页链接导入"
          description="粘贴小红书、抖音、B站、YouTube 等作品链接，自动识别作者并加入对标。"
          onClose={() => !importBusy && setImportOpen(false)}
        >
          <form onSubmit={(event) => void submitImport(event)}>
            <FieldGroup>
              <Field label="链接 URL">
                <Input
                  type="url"
                  required
                  autoFocus
                  placeholder="https://..."
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                />
              </Field>
              <Field label="导入目标">
                <Select
                  value={importTarget}
                  onChange={(e) =>
                    setImportTarget(e.target.value as "benchmark" | "both")
                  }
                >
                  <option value="benchmark">仅加入对标账号</option>
                  <option value="both">同时加入对标账号与内容库</option>
                </Select>
              </Field>
              <div className="ui-form-footer">
                <Button
                  type="button"
                  disabled={importBusy}
                  onClick={() => setImportOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={importBusy || !importUrl.trim()}
                >
                  {importBusy ? "解析导入中…" : "开始导入"}
                </Button>
              </div>
            </FieldGroup>
          </form>
        </Panel>
      ) : null}
      {source ? (
        <ContentDetail
          post={source}
          onClose={() => setSource(null)}
          onSaved={() => void load()}
        />
      ) : null}
    </div>
  );
}
