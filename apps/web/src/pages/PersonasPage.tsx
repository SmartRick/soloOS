import { useEffect, useState } from "react";
import type { OwnAccount, Persona, Platform } from "@maitian/shared";
import { api } from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import { PersonaForm } from "../components/PersonaForm";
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

export function PersonasPage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { personas, current, select, reload } = usePersona();
  const [editing, setEditing] = useState<Persona | null | undefined>(undefined);
  const [accounts, setAccounts] = useState<OwnAccount[]>([]);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountForm, setAccountForm] = useState({
    platform: "xiaohongshu" as Platform,
    accountKey: "",
    displayName: "",
    uid: "",
    chromeProfile: "",
    chromePort: "",
  });

  const loadAccounts = (personaId: string) => {
    api
      .accounts(personaId)
      .then((result) => setAccounts(result.items))
      .catch((err: unknown) => setAccountError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(() => {
    if (!current) {
      setAccounts([]);
      return;
    }
    loadAccounts(current.id);
  }, [current]);

  const addAccount = async () => {
    if (!current) return;
    setAccountSaving(true);
    setAccountError(null);
    try {
      await api.addAccount(current.id, {
        platform: accountForm.platform,
        accountKey: accountForm.accountKey.trim() || undefined,
        displayName: accountForm.displayName.trim(),
        uid: accountForm.uid.trim(),
        chromeProfile: accountForm.chromeProfile.trim() || undefined,
        chromePort: accountForm.chromePort ? Number(accountForm.chromePort) : undefined,
        enabled: true,
      });
      setAccountForm((prev) => ({
        ...prev,
        accountKey: "",
        displayName: "",
        uid: "",
        chromeProfile: "",
        chromePort: "",
      }));
      loadAccounts(current.id);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : String(err));
    } finally {
      setAccountSaving(false);
    }
  };

  const removeAccount = async (id: string) => {
    if (!current) return;
    await api.removeAccount(id);
    loadAccounts(current.id);
  };

  return (
    <>
      <PageHead
        title="画像与账号"
        description="一个创作者可以有多个画像；每个画像下面挂该画像所属的小红书、抖音等平台账号。切换画像后，总览、对标、复盘和 Agent 上下文都会跟着切换。"
        actions={
          <>
            <Button size="sm" onClick={() => setEditing(null)}>
              新建画像
            </Button>
            {current ? (
              <Button size="sm" variant="primary" onClick={() => setEditing(current)}>
                编辑当前画像
              </Button>
            ) : null}
          </>
        }
      />

      {personas.length === 0 ? (
        <Card>
          <Empty>还没有画像。先创建一个，例如「小说写作技巧」或「知识管理」。</Empty>
        </Card>
      ) : (
        <div className="grid grid-3" style={{ marginBottom: 16 }}>
          {personas.map((persona) => (
            <Card
              key={persona.id}
              className="card-hover"
              title={persona.name}
              note={persona.status === "archived" ? "已归档" : undefined}
            >
              <div className="muted" style={{ fontSize: 12.5, minHeight: 38 }}>
                {persona.positioning || "未填写定位"}
              </div>
              <div className="row wrap" style={{ margin: "10px 0" }}>
                <Badge tone={persona.id === current?.id ? "info" : "default"}>
                  {persona.vertical || "未设置赛道"}
                </Badge>
                <Badge>{persona.keywords.length} 个关键词</Badge>
                <Badge>
                  {formatNumber(persona.targetFollowersMin)}–{formatNumber(persona.targetFollowersMax)} 目标粉丝
                </Badge>
              </div>
              <div className="row wrap" style={{ marginBottom: 12 }}>
                {persona.formats.slice(0, 4).map((format) => (
                  <Badge key={format}>{format}</Badge>
                ))}
              </div>
              <div className="row">
                <Button
                  size="sm"
                  variant={persona.id === current?.id ? "primary" : "default"}
                  onClick={() => select(persona.id)}
                >
                  {persona.id === current?.id ? "当前画像" : "切换"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(persona)}>
                  编辑
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {current ? (
        <div className="grid grid-2">
          <Card title="当前画像详情" note={current.id}>
            <dl className="kv">
              <dt>定位</dt>
              <dd>{current.positioning || "—"}</dd>
              <dt>受众</dt>
              <dd>{current.audience || "—"}</dd>
              <dt>目的</dt>
              <dd>{current.goal || "—"}</dd>
              <dt>动机</dt>
              <dd>{current.motivation || "—"}</dd>
              <dt>文风</dt>
              <dd>{current.tone || "—"}</dd>
              <dt>红线</dt>
              <dd>{current.taboos.join("、") || "—"}</dd>
              <dt>关键词</dt>
              <dd>
                <div className="row wrap">
                  {current.keywords.length
                    ? current.keywords.map((keyword) => <Badge key={keyword.keyword}>{keyword.keyword}</Badge>)
                    : "—"}
                </div>
              </dd>
            </dl>
            <div className="row" style={{ marginTop: 14 }}>
              <Button size="sm" onClick={() => onNavigate("benchmarks")}>
                去添加对标账号
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onNavigate("agent")}>
                让 Agent 分析画像
              </Button>
            </div>
          </Card>

          <Card title="该画像的平台账号" note={`${accounts.length} 个`}>
            {accountError ? <div className="error-box">{accountError}</div> : null}
            {accounts.length === 0 ? (
              <Empty>还没有账号。下面添加一个小红书或抖音账号。</Empty>
            ) : (
              <div style={{ marginBottom: 14 }}>
                {accounts.map((account) => (
                  <div
                    key={account.id}
                    className="row"
                    style={{ padding: "9px 0", borderBottom: "1px solid var(--line)" }}
                  >
                    <span
                      className="dot"
                      style={{ background: PLATFORM_COLORS[account.platform] ?? "var(--t3)" }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 550, fontSize: 13 }}>
                        {PLATFORM_LABELS[account.platform] ?? account.platform}
                        {account.displayName ? ` · ${account.displayName}` : ""}
                      </div>
                      <div className="faint mono">
                        {account.id} {account.uid ? `· uid ${account.uid}` : ""}
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => void removeAccount(account.id)}>
                      移除
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-2">
              <Field label="平台">
                <Select
                  value={accountForm.platform}
                  onChange={(event) =>
                    setAccountForm((prev) => ({ ...prev, platform: event.target.value as Platform }))
                  }
                >
                  {PLATFORMS.map((platform) => (
                    <option key={platform} value={platform}>
                      {PLATFORM_LABELS[platform]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="账号标识" hint="留空自动生成；同平台多账号用 xhs@second。">
                <Input
                  value={accountForm.accountKey}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, accountKey: event.target.value }))}
                  placeholder="xhs"
                />
              </Field>
              <Field label="显示名称">
                <Input
                  value={accountForm.displayName}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, displayName: event.target.value }))}
                  placeholder="小说号"
                />
              </Field>
              <Field label="平台 UID" hint="用于校验登录账号，避免发错号。">
                <Input
                  value={accountForm.uid}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, uid: event.target.value }))}
                  placeholder="平台账号 ID"
                />
              </Field>
              <Field label="Chrome Profile" hint="同平台多账号时使用独立登录目录。">
                <Input
                  value={accountForm.chromeProfile}
                  onChange={(event) =>
                    setAccountForm((prev) => ({ ...prev, chromeProfile: event.target.value }))
                  }
                  placeholder="~/publish-hub/chrome-profile-accounts/xhs"
                />
              </Field>
              <Field label="CDP 端口">
                <Input
                  type="number"
                  value={accountForm.chromePort}
                  onChange={(event) => setAccountForm((prev) => ({ ...prev, chromePort: event.target.value }))}
                  placeholder="9333"
                />
              </Field>
            </div>
            <Button
              size="sm"
              variant="primary"
              onClick={() => void addAccount()}
              disabled={accountSaving}
            >
              {accountSaving ? "添加中…" : "添加账号到当前画像"}
            </Button>
          </Card>
        </div>
      ) : null}

      {editing !== undefined ? (
        <PersonaForm
          persona={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => {
            setEditing(undefined);
            void reload().then(() => select(saved.id));
          }}
        />
      ) : null}
    </>
  );
}
