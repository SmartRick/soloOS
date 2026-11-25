import { useEffect, useState } from "react";
import type { Health } from "../api";
import { api, type BenchmarkWithAuthor } from "../api";
import type { Platform } from "@maitian/shared";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  PageHead,
  PLATFORM_COLORS,
  PLATFORM_LABELS,
  Select,
  Textarea,
  formatDate,
  formatNumber,
} from "../components/ui";

const PLATFORMS: Platform[] = [
  "xiaohongshu",
  "douyin",
  "bilibili",
  "kuaishou",
  "channels",
  "youtube",
  "x",
  "instagram",
  "threads",
];

export function BenchmarksPage({ health, onNavigate }: { health: Health | null; onNavigate: (page: Page) => void }) {
  const { current } = usePersona();
  const [items, setItems] = useState<BenchmarkWithAuthor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState<number | "all" | null>(null);
  const [form, setForm] = useState({
    platform: "" as Platform | "",
    url: "",
    id: "",
    note: "",
    tags: "",
    sync: true,
  });

  const load = () => {
    if (!current) {
      setItems([]);
      return;
    }
    api
      .benchmarks(current.id)
      .then((result) => {
        setItems(result.items);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(load, [current]);

  const add = async () => {
    if (!current) return;
    setAdding(true);
    setError(null);
    try {
      const result = await api.addBenchmark(current.id, {
        platform: form.platform || undefined,
        url: form.url.trim() || undefined,
        id: form.id.trim() || undefined,
        note: form.note.trim(),
        tags: form.tags
          .split(/[、,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
        sync: form.sync,
      });
      if (result.syncError) setError(`账号已添加，但同步失败：${result.syncError}`);
      setForm((prev) => ({ ...prev, url: "", id: "", note: "", tags: "" }));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const sync = async (id: number) => {
    setSyncing(id);
    setError(null);
    try {
      await api.syncBenchmark(id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(null);
    }
  };

  const refreshAll = async () => {
    if (!current) return;
    setSyncing("all");
    setError(null);
    try {
      const result = await api.refreshBenchmarks(current.id);
      const failed = result.results.filter((item) => !item.ok);
      if (failed.length) setError(`${failed.length} 个账号同步失败：${failed.map((item) => item.error).join("；")}`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(null);
    }
  };

  if (!current) {
    return (
      <>
        <PageHead title="对标账号" description="先创建一个画像，再添加对标账号。" />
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
        title="对标账号"
        description="通过主页链接、分享文本或平台 ID 添加对标账号。DataXAPI 会解析资料、粉丝量级和最近作品，并归档到当前画像。"
        actions={
          <Button size="sm" onClick={() => void refreshAll()} disabled={syncing !== null || items.length === 0}>
            {syncing === "all" ? "同步中…" : "全部同步"}
          </Button>
        }
      />

      {!health?.dataxConfigured ? (
        <div className="info-box">
          未配置 DATAXAPI_API_KEY。添加/同步对标账号会失败；请在项目根目录 `.env` 中填写后重启服务。
        </div>
      ) : null}
      {error ? <div className="error-box">{error}</div> : null}

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 340px", alignItems: "start" }}>
        <div className="grid" style={{ gap: 12 }}>
          {items.length === 0 ? (
            <Card>
              <Empty>还没有对标账号。右侧添加第一个。</Empty>
            </Card>
          ) : (
            items.map((item) => (
              <Card key={item.id}>
                <div className="benchmark-head">
                  <div className="benchmark-avatar">{item.name.slice(0, 1) || "?"}</div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row wrap">
                      <span className="benchmark-name">{item.name || item.authorId}</span>
                      <span
                        className="dot"
                        style={{ background: PLATFORM_COLORS[item.platform] ?? "var(--t3)" }}
                      />
                      <Badge>{PLATFORM_LABELS[item.platform] ?? item.platform}</Badge>
                      <Badge tone="info">{item.tier}</Badge>
                    </div>
                    <div className="benchmark-meta">
                      粉丝 {formatNumber(item.followers ?? item.authorFollowers)} · 作品 {item.postCount} ·
                      最近同步 {formatDate(item.lastPostsAt ?? item.lastProfileAt)}
                    </div>
                    {item.tags.length ? (
                      <div className="row wrap" style={{ marginTop: 6 }}>
                        {item.tags.map((tag) => (
                          <Badge key={tag}>{tag}</Badge>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="row">
                    <Button size="sm" variant="ghost" onClick={() => void sync(item.id)} disabled={syncing !== null}>
                      {syncing === item.id ? "同步中…" : "同步"}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        if (!window.confirm(`移除对标账号「${item.name}」？`)) return;
                        void api.removeBenchmark(item.id).then(load);
                      }}
                    >
                      移除
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>

        <Card title="添加对标账号" note="主页链接 / ID">
          <Field label="平台" hint="留空则按链接自动识别。">
            <Select
              value={form.platform}
              onChange={(event) => setForm((prev) => ({ ...prev, platform: event.target.value as Platform | "" }))}
            >
              <option value="">自动识别</option>
              {PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {PLATFORM_LABELS[platform]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="主页链接 / 分享文本">
            <Textarea
              value={form.url}
              onChange={(event) => setForm((prev) => ({ ...prev, url: event.target.value }))}
              placeholder="https://www.xiaohongshu.com/user/profile/…"
            />
          </Field>
          <Field label="或平台账号 ID">
            <Input
              value={form.id}
              onChange={(event) => setForm((prev) => ({ ...prev, id: event.target.value }))}
              placeholder="小红书 user_id / 抖音 sec_uid"
            />
          </Field>
          <Field label="标签" hint="同量级、同赛道、头部参考…">
            <Input
              value={form.tags}
              onChange={(event) => setForm((prev) => ({ ...prev, tags: event.target.value }))}
              placeholder="同量级、同赛道"
            />
          </Field>
          <Field label="备注">
            <Input
              value={form.note}
              onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
              placeholder="为什么关注这个账号"
            />
          </Field>
          <label className="row" style={{ fontSize: 12.5, color: "var(--t2)", marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={form.sync}
              onChange={(event) => setForm((prev) => ({ ...prev, sync: event.target.checked }))}
            />
            添加后立即同步最近作品
          </label>
          <Button
            variant="primary"
            onClick={() => void add()}
            disabled={adding || (!form.url.trim() && !form.id.trim())}
            style={{ width: "100%" }}
          >
            {adding ? "解析并同步中…" : "添加对标账号"}
          </Button>
          <div className="hint" style={{ marginTop: 8 }}>
            添加会调用 DataXAPI（约 $0.002–0.04/次），全部调用和响应都会存档。
          </div>
        </Card>
      </div>
    </>
  );
}
