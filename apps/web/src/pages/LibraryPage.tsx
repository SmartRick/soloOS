import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { LibraryItem, Post } from "@maitian/shared";
import {
  PlusIcon,
  PencilSimpleIcon,
  ArchiveIcon,
  ArrowUUpLeftIcon,
  ChatCircleDotsIcon,
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  RowsIcon,
  ColumnsIcon,
} from "@phosphor-icons/react";
import { api } from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import { Button, Select, formatDate, PLATFORM_LABELS } from "../components/ui";
import {
  ActionMenu,
  EmptyState,
  FilterTabs,
  IconButton,
  Notice,
  SearchBox,
} from "../components/WorkspaceUi";
import {
  LibraryEditor,
  LIBRARY_STAGES,
  stageLabel,
} from "../components/LibraryEditor";
import { ContentDetail } from "../components/ContentDetail";
import { Card } from "../components/ui/card";
import { PlatformLogo } from "../components/PlatformLogo";

function exportDraft(item: LibraryItem) {
  const text =
    "# " +
    item.title +
    "\n\n" +
    (item.angle ? "## 创作角度\n\n" + item.angle + "\n\n" : "") +
    "## 草稿与素材\n\n" +
    item.notes +
    "\n\n" +
    item.tags.map((tag) => "#" + tag).join(" ");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = item.title.replace(/[\\/:*?"<>|]/g, "-") + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function LibraryPage({
  onNavigate: _onNavigate,
}: {
  onNavigate: (page: Page) => void;
}) {
  const { current } = usePersona();
  const navigate = useNavigate();
  const [items, setItems] = useState<LibraryItem[]>([]),
    [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("active"),
    [query, setQuery] = useState(""),
    [platform, setPlatform] = useState(""),
    [view, setView] = useState("list");
  const [editing, setEditing] = useState<LibraryItem | null | undefined>(
      undefined,
    ),
    [busy, setBusy] = useState<number | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [source, setSource] = useState<Post | null>(null),
    [selected, setSelected] = useState(new Set<number>()),
    [page, setPage] = useState(1);
  const load = useCallback(async () => {
    if (!current) return;
    const result = await api.library(current.id);
    setItems(result.items);
  }, [current?.id]);
  useEffect(() => {
    void load()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setLoading(false));
  }, [load]);
  useEffect(() => {
    setSelected(new Set());
    setPage(1);
  }, [filter, query, platform]);
  const filtered = useMemo(
    () =>
      items.filter((item) => {
        if (filter === "active" && item.status === "archived") return false;
        if (filter === "archived" && item.status !== "archived") return false;
        if (
          !["active", "archived"].includes(filter) &&
          (filter === "saved"
            ? !["inbox", "saved"].includes(item.status)
            : item.status !== filter)
        )
          return false;
        if (platform && item.platform !== platform) return false;
        return [item.title, item.angle, item.notes, ...item.tags]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase());
      }),
    [items, filter, query, platform],
  );
  const patch = async (item: LibraryItem, status: string) => {
    if (!current) return;
    setBusy(item.id);
    setError("");
    try {
      await api.updateLibrary(current.id, item.id, { status });
      await load();
      setNotice(status === "archived" ? "内容已归档" : "进度已更新");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const bulk = async (status: string) => {
    if (!current) return;
    setBusy(-1);
    setError("");
    try {
      const ids = [...selected];
      const results = await Promise.allSettled(
        ids.map((id) => api.updateLibrary(current.id, id, { status })),
      );
      const failed = ids.filter(
        (_, index) => results[index]?.status === "rejected",
      );
      await load();
      setSelected(new Set(failed));
      if (failed.length) setError(failed.length + " 条内容未能更新，请重试");
      else setNotice("已更新 " + results.length + " 条内容");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const openSource = async (item: LibraryItem) => {
    if (!current || !item.platform || !item.postId) return;
    setBusy(item.id);
    try {
      const data = await api.content(current.id, item.platform, item.postId);
      setSource(data.post);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };
  const actions = (item: LibraryItem) => [
    {
      label: "编辑内容",
      icon: <PencilSimpleIcon size={16} />,
      action: () => setEditing(item),
    },
    {
      label: "交给 Agent 继续创作",
      icon: <ChatCircleDotsIcon size={16} />,
      action: () => navigate("/agent?content=" + item.id),
    },
    {
      label: "导出草稿",
      icon: <DownloadSimpleIcon size={16} />,
      action: () => exportDraft(item),
    },
    ...(item.status === "archived"
      ? [
          {
            label: "恢复到待整理",
            icon: <ArrowUUpLeftIcon size={16} />,
            action: () => void patch(item, "saved"),
          },
        ]
      : [
          {
            label: "归档",
            icon: <ArchiveIcon size={16} />,
            action: () => void patch(item, "archived"),
          },
        ]),
  ];
  const tabs = [
    {
      id: "active",
      label: "全部内容",
      count: items.filter((item) => item.status !== "archived").length,
    },
    ...LIBRARY_STAGES.map((stage) => ({
      ...stage,
      count: items.filter((item) =>
        stage.id === "saved"
          ? ["saved", "inbox"].includes(item.status)
          : item.status === stage.id,
      ).length,
    })),
    {
      id: "archived",
      label: "归档",
      count: items.filter((item) => item.status === "archived").length,
    },
  ];
  useEffect(() => {
    setPage((value) =>
      Math.min(value, Math.max(1, Math.ceil(filtered.length / 20))),
    );
  }, [filtered.length]);
  const paged = filtered.slice((page - 1) * 20, page * 20);
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="workspace-toolbar">
        <div className="workspace-filters">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="搜索标题、标签或草稿"
          />
          <Select
            aria-label="内容平台"
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
          >
            <option value="">全部平台</option>
            {Object.entries(PLATFORM_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <Button
          variant="primary"
          onClick={() => setEditing(null)}
          disabled={!current}
        >
          <PlusIcon size={16} />
          新建内容
        </Button>
      </div>
      <div className="workspace-subbar">
        <FilterTabs value={filter} onChange={setFilter} items={tabs} />
        <div className="ui-view-switch">
          <IconButton
            label="列表视图"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <RowsIcon size={18} />
          </IconButton>
          <IconButton
            label="进度看板"
            aria-pressed={view === "board"}
            onClick={() => setView("board")}
          >
            <ColumnsIcon size={18} />
          </IconButton>
        </div>
      </div>
      {selected.size ? (
        <div className="ui-selection-bar">
          <span>已选择 {selected.size} 项</span>
          <Select
            aria-label="批量修改进度"
            value=""
            disabled={busy !== null}
            onChange={(e) => void bulk(e.target.value)}
          >
            <option value="" disabled>
              修改进度
            </option>
            {LIBRARY_STAGES.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.label}
              </option>
            ))}
            <option value="archived">归档</option>
          </Select>
          <button
            className="ui-text-button"
            onClick={() => setSelected(new Set())}
          >
            取消选择
          </button>
        </div>
      ) : null}
      {loading ? (
        <div className="ui-table-loading" role="status">
          加载内容库…
        </div>
      ) : !filtered.length ? (
        <EmptyState
          title={query ? "没有匹配的内容" : "这里还没有内容"}
          description="收藏推荐内容，或新建一条记录，逐步补充成自己的作品。"
          action={<Button onClick={() => setEditing(null)}>新建内容</Button>}
        />
      ) : view === "board" && filter !== "archived" ? (
        <div className="library-board">
          {LIBRARY_STAGES.filter(
            (stage) => filter === "active" || filter === stage.id,
          ).map((stage) => (
            <section key={stage.id} className="library-column">
              <header>
                <span className={"stage-dot stage-" + stage.id} />
                <strong>{stage.label}</strong>
                <span>
                  {
                    filtered.filter((item) =>
                      stage.id === "saved"
                        ? ["inbox", "saved"].includes(item.status)
                        : item.status === stage.id,
                    ).length
                  }
                </span>
              </header>
              {filtered
                .filter((item) =>
                  stage.id === "saved"
                    ? ["inbox", "saved"].includes(item.status)
                    : item.status === stage.id,
                )
                .map((item) => (
                  <Card className="library-board-item" key={item.id}>
                    <button
                      className="library-title"
                      onClick={() => setEditing(item)}
                    >
                      {item.title}
                    </button>
                    <p>
                      {item.angle || item.notes.slice(0, 100) || "尚未添加备注"}
                    </p>
                    <div className="ui-tags">
                      {item.tags.slice(0, 3).map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                    <footer>
                      <time>{formatDate(item.updatedAt)}</time>
                      <ActionMenu
                        items={actions(item)}
                        label={"操作：" + item.title}
                      />
                    </footer>
                  </Card>
                ))}
            </section>
          ))}
        </div>
      ) : (
        <div className="ui-table-wrap library-table">
          <table className="ui-table">
            <thead>
              <tr>
                <th className="ui-check-cell">
                  <input
                    aria-label="选择当前页"
                    type="checkbox"
                    checked={
                      paged.length > 0 &&
                      paged.every((item) => selected.has(item.id))
                    }
                    onChange={(e) =>
                      setSelected((previous) => {
                        const next = new Set(previous);
                        for (const item of paged) {
                          if (e.target.checked) next.add(item.id);
                          else next.delete(item.id);
                        }
                        return next;
                      })
                    }
                  />
                </th>
                <th>内容</th>
                <th>进度</th>
                <th>平台</th>
                <th>标签</th>
                <th>最近更新</th>
                <th className="ui-table-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {paged.map((item) => (
                <tr key={item.id}>
                  <td className="ui-check-cell">
                    <input
                      aria-label={"选择：" + item.title}
                      type="checkbox"
                      checked={selected.has(item.id)}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(item.id);
                          else next.delete(item.id);
                          return next;
                        })
                      }
                    />
                  </td>
                  <td className="library-title-cell">
                    <button
                      className="library-title"
                      onClick={() => setEditing(item)}
                    >
                      {item.title || "未命名内容"}
                    </button>
                    <p>
                      {item.angle ||
                        item.notes.slice(0, 70) ||
                        "添加创作角度与素材"}
                    </p>
                  </td>
                  <td>
                    <Select
                      className={"select stage-select stage-" + item.status}
                      aria-label={"修改进度：" + item.title}
                      value={item.status === "inbox" ? "saved" : item.status}
                      disabled={busy === item.id}
                      onChange={(e) => void patch(item, e.target.value)}
                    >
                      {LIBRARY_STAGES.map((stage) => (
                        <option key={stage.id} value={stage.id}>
                          {stage.label}
                        </option>
                      ))}
                      {item.status === "archived" ? (
                        <option value="archived">已归档</option>
                      ) : null}
                    </Select>
                  </td>
                  <td>
                    {item.platform ? (
                      <span className="ui-platform-label">
                        <PlatformLogo platform={item.platform} />
                        {PLATFORM_LABELS[item.platform]}
                      </span>
                    ) : (
                      <span className="ui-muted">未指定</span>
                    )}
                  </td>
                  <td>
                    <div className="ui-tags">
                      {item.tags.slice(0, 2).map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                  </td>
                  <td className="ui-muted ui-nowrap">
                    {formatDate(item.updatedAt)}
                  </td>
                  <td>
                    <div className="ui-actions">
                      {item.postId ? (
                        <IconButton
                          label={"查看来源：" + item.title}
                          disabled={busy === item.id}
                          onClick={() => void openSource(item)}
                        >
                          <ArrowSquareOutIcon size={17} />
                        </IconButton>
                      ) : null}
                      <IconButton
                        label={"编辑：" + item.title}
                        onClick={() => setEditing(item)}
                      >
                        <PencilSimpleIcon size={17} />
                      </IconButton>
                      <ActionMenu
                        items={actions(item)}
                        label={"操作：" + item.title}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="workspace-pagination">
        <span>共 {filtered.length} 条内容</span>
        {filtered.length > 20 && view === "list" ? (
          <div className="ui-actions">
            <Button
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              上一页
            </Button>
            <span>
              {page} / {Math.ceil(filtered.length / 20)}
            </span>
            <Button
              size="sm"
              disabled={page * 20 >= filtered.length}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </div>
        ) : null}
      </div>
      {editing !== undefined ? (
        <LibraryEditor
          item={editing ?? undefined}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            void load();
            setNotice("内容已保存");
          }}
        />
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
