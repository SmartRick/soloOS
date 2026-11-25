import { useEffect, useState } from "react";
import type { LibraryItem } from "@maitian/shared";
import { api } from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Badge,
  Button,
  Card,
  Empty,
  PageHead,
  PLATFORM_LABELS,
  formatDate,
} from "../components/ui";

function sourceUrl(item: LibraryItem): string {
  if (!item.platform || !item.postId) return "";
  if (item.platform === "xiaohongshu") return `https://www.xiaohongshu.com/explore/${item.postId}`;
  if (item.platform === "douyin") return `https://www.douyin.com/video/${item.postId}`;
  if (item.platform === "bilibili") return `https://www.bilibili.com/video/${item.postId}`;
  return "";
}

export function LibraryPage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { current } = usePersona();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [tab, setTab] = useState<"all" | "inspiration" | "topic">("all");
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    if (!current) {
      setItems([]);
      return;
    }
    api
      .library(current.id)
      .then((result) => setItems(result.items))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(load, [current]);

  const filtered = items.filter((item) => tab === "all" || item.kind === tab);

  const promote = async (item: LibraryItem) => {
    if (!current) return;
    await api.saveLibrary({
      personaId: current.id,
      kind: "topic",
      status: "selected",
      title: item.title,
      angle: item.angle,
      notes: item.notes,
      tags: item.tags,
      platform: item.platform ?? undefined,
      postId: item.postId ?? undefined,
    });
    load();
  };

  if (!current) {
    return (
      <>
        <PageHead title="灵感 / 选题" description="先把内容收藏到画像，再升级为选题。" />
        <Card>
          <Empty>
            还没有画像。
            <Button size="sm" variant="primary" onClick={() => onNavigate("personas")} style={{ marginLeft: 10 }}>
              去创建画像
            </Button>
          </Empty>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="灵感 / 选题"
        description="从推荐或对标内容里收藏的灵感，会按画像归档。升级为选题后，可以进入改写和发布链路。"
        actions={
          <Button size="sm" onClick={() => onNavigate("benchmarks")}>
            去对标账号找内容
          </Button>
        }
      />
      {error ? <div className="error-box">{error}</div> : null}
      <div className="tabs">
        {(
          [
            ["all", "全部"],
            ["inspiration", "灵感库"],
            ["topic", "选题库"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Card>
          <Empty>还没有内容。Agent 或后续推荐页可以把对标内容保存到这里。</Empty>
        </Card>
      ) : (
        <div className="grid grid-2">
          {filtered.map((item) => {
            const url = sourceUrl(item);
            return (
              <Card key={item.id}>
                <div className="row wrap" style={{ marginBottom: 8 }}>
                  <Badge tone={item.kind === "topic" ? "info" : "default"}>
                    {item.kind === "topic" ? "选题" : "灵感"}
                  </Badge>
                  <Badge>{item.status}</Badge>
                  {item.platform ? <Badge>{PLATFORM_LABELS[item.platform] ?? item.platform}</Badge> : null}
                  <span className="faint" style={{ marginLeft: "auto", fontSize: 11.5 }}>
                    {formatDate(item.updatedAt)}
                  </span>
                </div>
                <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 4 }}>
                  {item.title || "未命名内容"}
                </div>
                {item.angle ? <div className="muted" style={{ fontSize: 12.5 }}>{item.angle}</div> : null}
                {item.notes ? <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>{item.notes}</div> : null}
                <div className="row" style={{ marginTop: 12 }}>
                  {url ? (
                    <Button size="sm" variant="ghost" onClick={() => window.open(url, "_blank")}>
                      打开原帖
                    </Button>
                  ) : null}
                  {item.kind === "inspiration" ? (
                    <Button size="sm" variant="primary" onClick={() => void promote(item)}>
                      升级为选题
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void api.updateLibrary(item.id, { status: "archived" }).then(load)}
                  >
                    归档
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
