import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { useNavigate } from "react-router";
import type {
  LibraryFolder,
  LibraryItem,
  LibraryProposal,
  Post,
} from "@maitian/shared";
import {
  PlusIcon,
  PencilSimpleIcon,
  ArchiveIcon,
  ArrowUUpLeftIcon,
  ChatCircleDotsIcon,
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  FolderIcon,
  FolderSimplePlusIcon,
  TrashIcon,
  TagIcon,
  SparkleIcon,
} from "@phosphor-icons/react";
import { api } from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Button,
  Input,
  Select,
  Modal,
  formatDate,
  PLATFORM_LABELS,
} from "../components/ui";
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
import { Cover } from "../components/Cover";
import { PlatformLogo } from "../components/PlatformLogo";
import { Field } from "../components/ui";
import { FieldGroup } from "../components/ui/field";

function exportDraft(item: LibraryItem) {
  const source =
    item.platform && item.postId
      ? `\n\n> 来源：${PLATFORM_LABELS[item.platform] ?? item.platform} · ${item.postId}`
      : "";
  const text = [
    "# " + item.title,
    item.angle ? "## 创作角度\n\n" + item.angle : "",
    item.body ? "## 稿件\n\n" + item.body : "",
    item.notes ? "## 素材与备注\n\n" + item.notes : "",
    item.tags.map((tag) => "#" + tag).join(" "),
    source,
  ]
    .filter(Boolean)
    .join("\n\n");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = item.title.replace(/[\\/:*?"<>|]/g, "-") + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function snippet(item: LibraryItem): string {
  const value = item.body || item.angle || item.notes;
  return value.replace(/\s+/g, " ").slice(0, 120) || "还没有正文，打开继续写";
}

function LibraryCard({
  item,
  folder,
  busy,
  proposalCount,
  onEdit,
  onSource,
  onAgent,
  onArchive,
  onRestore,
  onExport,
}: {
  item: LibraryItem;
  folder?: LibraryFolder;
  busy: boolean;
  proposalCount: number;
  onEdit: () => void;
  onSource: () => void;
  onAgent: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onExport: () => void;
}) {
  return (
    <article
      className="library-card"
      draggable
      title="拖到左侧文件夹可以移动分组"
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", String(item.id));
        event.dataTransfer.effectAllowed = "move";
      }}
    >
      <button
        className="library-card-cover"
        onClick={onEdit}
        aria-label={`打开内容：${item.title}`}
      >
        <Cover
          src={item.coverUrl}
          className="library-cover-img"
          alt={item.title}
          fallback={
            <span className="library-cover-fallback">
              <strong>{item.title.slice(0, 2) || "内容"}</strong>
              <small>{stageLabel(item.status)}</small>
            </span>
          }
        />
        <span className={"library-stage stage-" + item.status}>
          {stageLabel(item.status)}
        </span>
        {item.platform ? (
          <span className="library-platform">
            <PlatformLogo platform={item.platform} />
            {PLATFORM_LABELS[item.platform]}
          </span>
        ) : null}
      </button>
      <div className="library-card-body">
        <button className="library-card-title" onClick={onEdit}>
          {item.title || "未命名内容"}
        </button>
        <p className="library-card-snippet">{snippet(item)}</p>
        <div className="library-card-meta">
          {folder ? (
            <span>
              <FolderIcon size={13} />
              {folder.name}
            </span>
          ) : (
            <span className="ui-muted">未分组</span>
          )}
          <time>{formatDate(item.updatedAt)}</time>
        </div>
        {item.tags.length ? (
          <div className="ui-tags">
            {item.tags.slice(0, 3).map((tag) => (
              <span key={tag}>
                <TagIcon size={11} />
                {tag}
              </span>
            ))}
          </div>
        ) : null}
        <footer className="library-card-footer">
          <span className="library-card-footer-meta">
            <span className="ui-muted">r{item.revision}</span>
            {proposalCount > 0 ? (
              <span className="library-proposal-count">
                <SparkleIcon size={12} />
                {proposalCount} 条建议
              </span>
            ) : null}
          </span>
          <div className="ui-actions">
            {item.postId ? (
              <IconButton
                label={"查看来源：" + item.title}
                onClick={onSource}
                disabled={busy}
              >
                <ArrowSquareOutIcon size={16} />
              </IconButton>
            ) : null}
            <IconButton
              label={"编辑：" + item.title}
              onClick={onEdit}
              disabled={busy}
            >
              <PencilSimpleIcon size={16} />
            </IconButton>
            <ActionMenu
              label={"操作：" + item.title}
              items={[
                {
                  label: "交给 Agent 继续创作",
                  icon: <ChatCircleDotsIcon size={16} />,
                  action: onAgent,
                },
                {
                  label: "导出 Markdown",
                  icon: <DownloadSimpleIcon size={16} />,
                  action: onExport,
                },
                ...(item.status === "archived"
                  ? [
                      {
                        label: "恢复到待整理",
                        icon: <ArrowUUpLeftIcon size={16} />,
                        action: onRestore,
                      },
                    ]
                  : [
                      {
                        label: "归档",
                        icon: <ArchiveIcon size={16} />,
                        action: onArchive,
                      },
                    ]),
              ]}
            />
          </div>
        </footer>
      </div>
    </article>
  );
}

export function LibraryPage({
  onNavigate: _onNavigate,
}: {
  onNavigate: (page: Page) => void;
}) {
  const { current } = usePersona();
  const navigate = useNavigate();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [folders, setFolders] = useState<LibraryFolder[]>([]);
  const [proposals, setProposals] = useState<LibraryProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [folderFilter, setFolderFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LibraryItem | null | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [source, setSource] = useState<Post | null>(null);
  const [folderDialog, setFolderDialog] = useState<
    { folder?: LibraryFolder; name: string } | null
  >(null);
  const [deletingFolder, setDeletingFolder] =
    useState<LibraryFolder | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!current) return;
    const [library, folderList, proposalList] = await Promise.all([
      api.library(current.id),
      api.folders(current.id),
      api.libraryProposals(current.id, "pending"),
    ]);
    setItems(library.items);
    setFolders(folderList.items);
    setProposals(proposalList.items);
  }, [current?.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void load()
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [filter, folderFilter, query, platform]);

  const filtered = useMemo(
    () =>
      items.filter((item) => {
        if (filter === "all" && item.status === "archived") return false;
        if (filter === "archived" && item.status !== "archived") return false;
        if (!["all", "archived"].includes(filter) && item.status !== filter)
          return false;
        if (folderFilter === "none" && item.folderId != null) return false;
        if (
          folderFilter !== "all" &&
          folderFilter !== "none" &&
          item.folderId !== Number(folderFilter)
        )
          return false;
        if (platform && item.platform !== platform) return false;
        return [item.title, item.angle, item.body, item.notes, ...item.tags]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase());
      }),
    [items, filter, folderFilter, platform, query],
  );
  const paged = filtered.slice((page - 1) * 24, page * 24);
  const folderOf = (item: LibraryItem) =>
    folders.find((folder) => folder.id === item.folderId);
  const proposalCounts = useMemo(() => {
    const counts = new Map<number, number>();
    proposals.forEach((proposal) => {
      counts.set(proposal.itemId, (counts.get(proposal.itemId) ?? 0) + 1);
    });
    return counts;
  }, [proposals]);
  const tabs = [
    {
      id: "all",
      label: "全部内容",
      count: items.filter((item) => item.status !== "archived").length,
    },
    ...LIBRARY_STAGES.map((stage) => ({
      ...stage,
      count: items.filter((item) => item.status === stage.id).length,
    })),
    {
      id: "archived",
      label: "归档",
      count: items.filter((item) => item.status === "archived").length,
    },
  ];

  const patch = async (item: LibraryItem, status: LibraryItem["status"]) => {
    setBusy(item.id);
    setError("");
    try {
      const saved = await api.updateLibrary(item.personaId, item.id, {
        status,
        expectedRevision: item.revision,
      });
      setItems((prev) =>
        prev.map((row) => (row.id === saved.id ? saved : row)),
      );
      setNotice(status === "archived" ? "内容已归档" : "内容已恢复");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const openSource = async (item: LibraryItem) => {
    if (!item.platform || !item.postId) return;
    setBusy(item.id);
    try {
      const data = await api.content(
        item.personaId,
        item.platform,
        item.postId,
      );
      setSource(data.post);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
    }
  };

  const savedItem = (item: LibraryItem) => {
    setItems((prev) => {
      const index = prev.findIndex((row) => row.id === item.id);
      if (index < 0) return [item, ...prev];
      return prev.map((row) => (row.id === item.id ? item : row));
    });
  };

  const moveToFolder = async (
    itemId: number,
    folderId: number | null,
    folderName = "未分组",
  ) => {
    const item = items.find((row) => row.id === itemId);
    if (!item || item.folderId === folderId) return;
    setBusy(itemId);
    setError("");
    setItems((prev) =>
      prev.map((row) => (row.id === itemId ? { ...row, folderId } : row)),
    );
    try {
      const saved = await api.updateLibrary(item.personaId, item.id, {
        folderId,
        expectedRevision: item.revision,
      });
      setItems((prev) =>
        prev.map((row) => (row.id === saved.id ? saved : row)),
      );
      setFolders((await api.folders(item.personaId)).items);
      setNotice("已移动到「" + folderName + "」");
    } catch (reason) {
      await load().catch(() => undefined);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(null);
      setDropTarget(null);
    }
  };

  const dropOn = (event: DragEvent, folderId: number | null) => {
    event.preventDefault();
    const id = Number(event.dataTransfer.getData("text/plain"));
    const name =
      folderId == null
        ? "未分组"
        : (folders.find((folder) => folder.id === folderId)?.name ?? "文件夹");
    setDropTarget(null);
    if (id) void moveToFolder(id, folderId, name);
  };

  const saveFolder = async () => {
    if (!current || !folderDialog) return;
    const name = folderDialog.name.trim();
    if (!name) return;
    setFolderBusy(true);
    setError("");
    try {
      if (folderDialog.folder) {
        await api.updateFolder(current.id, folderDialog.folder.id, { name });
        setNotice("文件夹已重命名");
      } else {
        await api.createFolder(current.id, name);
        setNotice("文件夹已创建");
      }
      setFolderDialog(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setFolderBusy(false);
    }
  };

  const removeFolder = async () => {
    if (!current || !deletingFolder) return;
    setFolderBusy(true);
    setError("");
    try {
      await api.deleteFolder(current.id, deletingFolder.id);
      if (folderFilter === String(deletingFolder.id)) setFolderFilter("all");
      setDeletingFolder(null);
      setNotice("文件夹已删除，内容已移到未分组");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setFolderBusy(false);
    }
  };

  return (
    <div className="workspace library-workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="workspace-toolbar">
        <div className="workspace-filters">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="搜索标题、正文、标签或素材"
          />
          <Select
            aria-label="内容平台"
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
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
      </div>
      <div className="library-layout">
        <aside className="library-folders" aria-label="内容库文件夹">
          <header>
            <span>文件夹</span>
            <IconButton
              label="新建文件夹"
              onClick={() => setFolderDialog({ name: "" })}
              disabled={!current}
            >
              <FolderSimplePlusIcon size={17} />
            </IconButton>
          </header>
          <button
            className={folderFilter === "all" ? "on" : ""}
            onClick={() => setFolderFilter("all")}
          >
            <FolderIcon size={15} weight="fill" />
            <span>全部内容</span>
            <b>{items.filter((item) => item.status !== "archived").length}</b>
          </button>
          <button
            className={
              (folderFilter === "none" ? "on " : "") +
              (dropTarget === "none" ? "is-drop" : "")
            }
            onClick={() => setFolderFilter("none")}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget("none");
            }}
            onDragLeave={() => setDropTarget(null)}
            onDrop={(event) => dropOn(event, null)}
          >
            <FolderIcon size={15} />
            <span>未分组</span>
            <b>{items.filter((item) => item.folderId == null).length}</b>
          </button>
          {folders.map((folder) => (
            <div
              className={
                "library-folder-row " +
                (folderFilter === String(folder.id) ? "on " : "") +
                (dropTarget === String(folder.id) ? "is-drop" : "")
              }
              key={folder.id}
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropTarget(String(folder.id));
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(event) => dropOn(event, folder.id)}
            >
              <button onClick={() => setFolderFilter(String(folder.id))}>
                <FolderIcon size={15} weight="fill" />
                <span title={folder.name}>{folder.name}</span>
                <b>{folder.itemCount}</b>
              </button>
              <ActionMenu
                label={"文件夹操作：" + folder.name}
                items={[
                  {
                    label: "重命名",
                    icon: <PencilSimpleIcon size={15} />,
                    action: () =>
                      setFolderDialog({ folder, name: folder.name }),
                  },
                  {
                    label: "删除文件夹",
                    icon: <TrashIcon size={15} />,
                    action: () => setDeletingFolder(folder),
                    danger: true,
                  },
                ]}
              />
            </div>
          ))}
          {folders.length === 0 ? (
            <p className="ui-muted library-folder-empty">
              用文件夹把对标素材、原创选题和已发稿件分开。
            </p>
          ) : null}
        </aside>
        <div className="library-content">
          {loading ? (
            <div className="ui-table-loading" role="status">
              加载内容库…
            </div>
          ) : !filtered.length ? (
            <EmptyState
              title={query ? "没有匹配的内容" : "这里还没有内容"}
              description={
                query
                  ? "换个关键词或调整筛选条件。"
                  : "从每日情报的详情加入内容库，或新建一条自己的选题。"
              }
              action={
                <Button onClick={() => setEditing(null)}>新建内容</Button>
              }
            />
          ) : (
            <div className="library-card-grid">
              {paged.map((item) => (
                <LibraryCard
                  key={item.id}
                  item={item}
                  folder={folderOf(item)}
                  busy={busy === item.id}
                  proposalCount={proposalCounts.get(item.id) ?? 0}
                  onEdit={() => setEditing(item)}
                  onSource={() => void openSource(item)}
                  onAgent={() => navigate("/agent?content=" + item.id)}
                  onArchive={() => void patch(item, "archived")}
                  onRestore={() => void patch(item, "saved")}
                  onExport={() => exportDraft(item)}
                />
              ))}
            </div>
          )}
          <div className="workspace-pagination">
            <span>共 {filtered.length} 条内容</span>
            {filtered.length > 24 ? (
              <div className="ui-actions">
                <Button
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  上一页
                </Button>
                <span>
                  {page} / {Math.ceil(filtered.length / 24)}
                </span>
                <Button
                  size="sm"
                  disabled={page * 24 >= filtered.length}
                  onClick={() => setPage((value) => value + 1)}
                >
                  下一页
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {editing !== undefined ? (
        <LibraryEditor
          item={editing ?? undefined}
          folders={folders}
          defaultFolderId={
            folderFilter !== "all" && folderFilter !== "none"
              ? Number(folderFilter)
              : null
          }
          onClose={() => {
            setEditing(undefined);
            void load();
          }}
          onSaved={savedItem}
        />
      ) : null}
      {source ? (
        <ContentDetail
          post={source}
          onClose={() => setSource(null)}
          onSaved={() => void load()}
        />
      ) : null}
      {folderDialog ? (
        <Modal
          title={folderDialog.folder ? "重命名文件夹" : "新建文件夹"}
          subtitle="文件夹只作用于当前画像的内容库"
          onClose={() => {
            if (!folderBusy) setFolderDialog(null);
          }}
        >
          <FieldGroup>
            <Field label="文件夹名称">
              <Input
                autoFocus
                maxLength={40}
                value={folderDialog.name}
                onChange={(event) =>
                  setFolderDialog((value) =>
                    value ? { ...value, name: event.target.value } : value,
                  )
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void saveFolder();
                  }
                }}
              />
            </Field>
            <div className="ui-form-footer">
              <Button
                disabled={folderBusy}
                onClick={() => setFolderDialog(null)}
              >
                取消
              </Button>
              <Button
                variant="primary"
                disabled={folderBusy || !folderDialog.name.trim()}
                onClick={() => void saveFolder()}
              >
                保存
              </Button>
            </div>
          </FieldGroup>
        </Modal>
      ) : null}
      {deletingFolder ? (
        <Modal
          title="删除文件夹"
          subtitle={deletingFolder.name}
          onClose={() => {
            if (!folderBusy) setDeletingFolder(null);
          }}
        >
          <p>
            文件夹里的内容会移到“未分组”，稿件和版本不会删除。
          </p>
          <div className="ui-form-footer">
            <Button
              disabled={folderBusy}
              onClick={() => setDeletingFolder(null)}
            >
              取消
            </Button>
            <Button
              variant="danger"
              disabled={folderBusy}
              onClick={() => void removeFolder()}
            >
              删除文件夹
            </Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
