import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { toWorkspacePlatform, type OwnAccount, type Persona, type Platform } from "@maitian/shared";
import {
  ArchiveIcon,
  ArrowSquareOutIcon,
  ArrowUUpLeftIcon,
  LinkSimpleIcon,
  PlusIcon,
  PencilSimpleIcon,
  ArrowRightIcon,
  PauseIcon,
  PlayIcon,
  SparkleIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { api, type LegacyPublishSystem } from "../api";
import { usePersona } from "../state/persona";
import type { Page } from "../components/AppShell";
import { PersonaForm } from "../components/PersonaForm";
import {
  Button,
  Field,
  Input,
  Select,
  PLATFORM_LABELS,
} from "../components/ui";
import {
  ActionMenu,
  EmptyState,
  IconButton,
  Notice,
  Panel,
} from "../components/WorkspaceUi";
import { Card } from "../components/ui/card";
import { FieldGroup } from "../components/ui/field";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PlatformLogo } from "../components/PlatformLogo";
import { StatusChip } from "../components/PublishUi";

type HostedPlatform = LegacyPublishSystem["health"]["platforms"][number];

function AccountEditor({
  account,
  onClose,
  onSaved,
}: {
  account?: OwnAccount;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { current } = usePersona();
  const [form, setForm] = useState({
    platform: account?.platform ?? "xiaohongshu",
    displayName: account?.displayName ?? "",
    uid: account?.uid ?? "",
    enabled: account?.enabled ?? true,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const submit = async () => {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      const fields = {
        displayName: form.displayName.trim(),
        uid: form.uid.trim(),
        enabled: form.enabled,
      };
      if (account) await api.updateAccount(current.id, account.id, fields);
      else
        await api.addAccount(current.id, {
          ...fields,
          platform: form.platform,
        });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel
      title={account ? "编辑关联账号" : "关联平台账号"}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FieldGroup>
          <Notice message={error} error />
          <Field label="平台" required>
            <Select
              disabled={!!account}
              value={form.platform}
              onChange={(e) =>
                setForm({ ...form, platform: e.target.value as Platform })
              }
            >
              {Object.entries(PLATFORM_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="账号昵称" required>
            <Input
              required
              maxLength={80}
              autoFocus
              value={form.displayName}
              onChange={(e) =>
                setForm({ ...form, displayName: e.target.value })
              }
              placeholder="例如：阿麦聊 AI"
            />
          </Field>
          <Field label="平台 ID / 主页号（可选）" hint="仅用于备注识别；扫码登录与数据采集由「系统与集成」统一托管。">
            <Input
              maxLength={120}
              value={form.uid}
              onChange={(e) => setForm({ ...form, uid: e.target.value })}
              placeholder="可选填写，如小红书号 / B站 UID"
            />
          </Field>
          <label className="ui-checkbox-label">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            在当前画像中启用
          </label>
          <div className="ui-form-footer">
            <Button disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={busy || !form.displayName.trim()}
            >
              {busy ? "保存中…" : "保存关联"}
            </Button>
          </div>
        </FieldGroup>
      </form>
    </Panel>
  );
}
export function PersonasPage({
  onNavigate,
}: {
  onNavigate: (page: Page) => void;
}) {
  const navigate = useNavigate();
  const { personas, current, select, reload } = usePersona();
  const [editing, setEditing] = useState<Persona | null | undefined>(undefined),
    [profile, setProfile] = useState<Persona | null>(null),
    [accounts, setAccounts] = useState<OwnAccount[]>([]),
    [hostedPlatforms, setHostedPlatforms] = useState<HostedPlatform[]>([]),
    [linkingId, setLinkingId] = useState<string | null>(null),
    [accountForm, setAccountForm] = useState<OwnAccount | null | undefined>(
      undefined,
    ),
    [removing, setRemoving] = useState<OwnAccount | null>(null),
    [showArchived, setShowArchived] = useState(false),
    [archivedPersonas, setArchivedPersonas] = useState<Persona[]>([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const loadArchived = useCallback(async () => {
    const res = await api.personas(true);
    setArchivedPersonas(res.items.filter((p) => p.status === "archived"));
  }, []);
  useEffect(() => {
    if (showArchived) {
      void loadArchived().catch((reason: Error) => setError(reason.message));
    }
  }, [showArchived, loadArchived, personas.length]);
  const archiveOne = async (persona: Persona) => {
    if (personas.length <= 1) {
      setError("至少保留 1 个启用中的创作画像。");
      return;
    }
    if (!window.confirm(`确认归档画像「${persona.name}」？归档后数据保留，可随时恢复。`))
      return;
    setError("");
    try {
      await api.archivePersona(persona.id);
      await reload();
      if (showArchived) await loadArchived();
      setNotice(`画像「${persona.name}」已归档`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const restoreOne = async (persona: Persona) => {
    setError("");
    try {
      await api.restorePersona(persona.id);
      await reload();
      await loadArchived();
      setNotice(`画像「${persona.name}」已恢复`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const load = useCallback(async () => {
    if (!current) {
      setAccounts([]);
      return;
    }
    const result = await api.accounts(current.id);
    setAccounts(result.items);
  }, [current?.id]);
  useEffect(() => {
    void load().catch((reason: Error) => setError(reason.message));
  }, [load]);
  useEffect(() => {
    let active = true;
    void api
      .publishLegacySystem()
      .then((res) => {
        if (active) setHostedPlatforms(res.health.platforms);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const hostedByWorkspacePlatform = new Map<Platform, HostedPlatform>();
  for (const hp of hostedPlatforms) {
    const mapped = toWorkspacePlatform(hp.id);
    if (mapped) hostedByWorkspacePlatform.set(mapped, hp);
  }
  const boundPlatforms = new Set(accounts.map((a) => a.platform));
  const quickLinkCandidates = hostedPlatforms
    .filter((hp) => !hp.disabled)
    .map((hp) => ({ hp, wp: toWorkspacePlatform(hp.id) }))
    .filter(
      (entry): entry is { hp: HostedPlatform; wp: Platform } =>
        Boolean(entry.wp && !boundPlatforms.has(entry.wp)),
    );
  const quickLink = async (wp: Platform, label: string) => {
    if (!current) return;
    setLinkingId(wp);
    setError("");
    try {
      await api.addAccount(current.id, {
        platform: wp,
        displayName: `${current.name} · ${label}`,
        enabled: true,
      });
      await load();
      setNotice(`已将托管平台「${label}」关联到当前画像`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLinkingId(null);
    }
  };
  const toggle = async (account: OwnAccount) => {
    if (!current) return;
    try {
      await api.updateAccount(current.id, account.id, {
        enabled: !account.enabled,
      });
      await load();
      setNotice("账号状态已更新");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const remove = async () => {
    if (!removing) return;
    try {
      await api.removeAccount(removing.id);
      setRemoving(null);
      await load();
      setNotice("账号已移除");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return (
    <div className="workspace">
      <Notice message={error} error onClose={() => setError("")} />
      <Notice message={notice} onClose={() => setNotice("")} />
      <div className="workspace-toolbar">
        <span className="workspace-context-label">
          {personas.length} 个创作画像
        </span>
        <div className="ui-actions">
          <Button
            size="sm"
            variant={showArchived ? "primary" : "ghost"}
            onClick={() => setShowArchived((v) => !v)}
          >
            <ArchiveIcon size={15} />
            {showArchived ? "隐藏已归档" : "查看已归档"}
          </Button>
          <Button variant="primary" onClick={() => setEditing(null)}>
            <PlusIcon size={16} />
            新建画像
          </Button>
          <Button
            size="sm"
            onClick={() => navigate("/agent?mode=create-persona")}
          >
            <SparkleIcon size={14} weight="duotone" />
            AI 对话建画像
          </Button>
        </div>
      </div>
      <div className="persona-grid">
        {personas.map((persona, index) => (
          <Card
            className={
              "persona-card " + (current?.id === persona.id ? "is-current" : "")
            }
            key={persona.id}
          >
            <div className="persona-card-heading">
              <span className={"account-avatar tone-" + (index % 4)}>
                {persona.name.slice(0, 1)}
              </span>
              <div>
                <button onClick={() => setProfile(persona)}>
                  {persona.name}
                </button>
                <span>{persona.vertical || "尚未设置赛道"}</span>
              </div>
              <div className="ui-actions">
                <IconButton
                  label={"编辑画像：" + persona.name}
                  onClick={() => setEditing(persona)}
                >
                  <PencilSimpleIcon size={17} />
                </IconButton>
                {personas.length > 1 ? (
                  <IconButton
                    label={"归档画像：" + persona.name}
                    onClick={() => void archiveOne(persona)}
                  >
                    <ArchiveIcon size={16} />
                  </IconButton>
                ) : null}
              </div>
            </div>
            <p>
              {persona.positioning || "补充定位，让内容推荐更贴合这个画像。"}
            </p>
            <div className="ui-tags">
              {persona.keywords
                .filter((item) => item.kind !== "exclude")
                .slice(0, 4)
                .map((keyword) => (
                  <span key={keyword.keyword}>{keyword.keyword}</span>
                ))}
            </div>
            <footer>
              <Button size="sm" onClick={() => setProfile(persona)}>
                查看画像
                <ArrowRightIcon size={14} />
              </Button>
              <button
                className={
                  "persona-select " +
                  (persona.id === current?.id ? "is-current" : "")
                }
                onClick={() => select(persona.id)}
              >
                {persona.id === current?.id ? "当前画像" : "切换到此画像"}
              </button>
            </footer>
          </Card>
        ))}
      </div>
      {showArchived ? (
        <section className="workspace-section">
          <div className="ui-section-title">
            <h3>
              已归档画像 <span>{archivedPersonas.length} 个</span>
            </h3>
          </div>
          {archivedPersonas.length ? (
            <div className="persona-grid">
              {archivedPersonas.map((persona) => (
                <Card
                  className="persona-card"
                  style={{ opacity: 0.78 }}
                  key={persona.id}
                >
                  <div className="persona-card-heading">
                    <span className="account-avatar tone-0">
                      {persona.name.slice(0, 1)}
                    </span>
                    <div>
                      <strong>{persona.name}</strong>
                      <span>{persona.vertical || "已归档"}</span>
                    </div>
                  </div>
                  <p>{persona.positioning || "已归档，数据保留在本地数据库。"}</p>
                  <footer>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void restoreOne(persona)}
                    >
                      <ArrowUUpLeftIcon size={14} /> 恢复画像
                    </Button>
                  </footer>
                </Card>
              ))}
            </div>
          ) : (
            <p className="ui-muted" style={{ fontSize: 13 }}>
              没有已归档的创作画像。
            </p>
          )}
        </section>
      ) : null}
      <section className="workspace-section persona-account-section">
        <div className="ui-section-title">
          <div>
            <h3>
              关联的平台账号 <span>{current?.name}</span>
            </h3>
            <p className="ui-muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
              扫码登录与数据采集由「系统与集成 → 平台账号与登录」统一托管，此处仅标记哪些账号归属当前画像（供 AI 分析与推荐参考）。
            </p>
          </div>
          <div className="ui-actions">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => navigate("/system?tab=accounts")}
            >
              <ArrowSquareOutIcon size={14} />
              去扫码登录 / 同步
            </Button>
            <Button
              size="sm"
              disabled={!current}
              onClick={() => setAccountForm(null)}
            >
              <PlusIcon size={15} />
              手动关联
            </Button>
          </div>
        </div>
        {current && quickLinkCandidates.length ? (
          <div className="persona-quick-link-bar">
            <span>从已启用托管平台一键关联：</span>
            {quickLinkCandidates.map(({ hp, wp }) => (
              <button
                key={hp.id}
                type="button"
                className="persona-quick-link-chip"
                disabled={linkingId === wp}
                onClick={() => void quickLink(wp, PLATFORM_LABELS[wp] || hp.name)}
              >
                <PlatformLogo platform={wp} />
                <b>{PLATFORM_LABELS[wp] || hp.name}</b>
                {hp.state === "ok" ? <i className="is-ok">已登录</i> : null}
                <LinkSimpleIcon size={12} />
              </button>
            ))}
          </div>
        ) : null}
        {accounts.length ? (
          <Table variant="embedded">
            <TableHeader>
              <TableRow>
                <TableHead>平台账号</TableHead>
                <TableHead>平台 ID</TableHead>
                <TableHead>托管登录态</TableHead>
                <TableHead>归属状态</TableHead>
                <TableHead align="right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => {
                const hosted = hostedByWorkspacePlatform.get(account.platform);
                const loginState =
                  hosted?.state === "ok"
                    ? "ok"
                    : hosted?.state === "out"
                      ? "not_logged_in"
                      : "idle";
                const loginLabel = !hosted
                  ? "仅记录"
                  : hosted.disabled
                    ? "平台已停用"
                    : hosted.state === "ok"
                      ? "已登录"
                      : hosted.state === "out"
                        ? "未登录"
                        : "待检查";
                return (
                  <TableRow key={account.id}>
                    <TableCell>
                      <span className="ui-platform-label">
                        <PlatformLogo platform={account.platform} />
                        <strong>
                          {account.displayName ||
                            PLATFORM_LABELS[account.platform]}
                        </strong>
                      </span>
                    </TableCell>
                    <TableCell className="ui-muted">{account.uid || "–"}</TableCell>
                    <TableCell>
                      <StatusChip state={loginState} label={loginLabel} />
                    </TableCell>
                    <TableCell>
                      <span
                        className={
                          "tracking-status " + (account.enabled ? "" : "paused")
                        }
                      >
                        {account.enabled ? "已启用" : "已停用"}
                      </span>
                    </TableCell>
                    <TableCell align="right">
                      <div className="ui-actions" style={{ justifyContent: "flex-end" }}>
                        {hosted && hosted.state !== "ok" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => navigate("/system?tab=accounts")}
                          >
                            去登录
                          </Button>
                        ) : null}
                        <IconButton
                          label={"编辑账号：" + account.displayName}
                          onClick={() => setAccountForm(account)}
                        >
                          <PencilSimpleIcon size={16} />
                        </IconButton>
                        <ActionMenu
                          label={"账号操作：" + account.displayName}
                          items={[
                            {
                              label: account.enabled ? "停用关联" : "启用关联",
                              icon: account.enabled ? (
                                <PauseIcon size={16} />
                              ) : (
                                <PlayIcon size={16} />
                              ),
                              action: () => void toggle(account),
                            },
                            {
                              label: "解除关联",
                              icon: <TrashIcon size={16} />,
                              action: () => setRemoving(account),
                              danger: true,
                            },
                          ]}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <EmptyState
            title="当前画像还没有关联平台账号"
            description="点击上方已启用平台一键关联，或前往「系统与集成」扫码登录后同步。"
          />
        )}
      </section>
      {profile ? (
        <Panel
          title={profile.name}
          wide
          onClose={() => setProfile(null)}
        >
          <dl className="persona-profile">
            {[
              ["内容定位", profile.positioning],
              ["目标受众", profile.audience],
              ["创作目标", profile.goal],
              ["文风", profile.tone],
              ["内容形式", profile.formats.join("、")],
              ["更新频率", profile.cadence],
              ["创作边界", profile.taboos.join("、")],
              [
                "排除关键词",
                profile.keywords
                  .filter((item) => item.kind === "exclude")
                  .map((item) => item.keyword)
                  .join("、"),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || "尚未填写"}</dd>
              </div>
            ))}
          </dl>
          <div className="ui-actions">
            <Button
              variant="primary"
              onClick={() => {
                setEditing(profile);
                setProfile(null);
              }}
            >
              <PencilSimpleIcon size={15} />
              编辑画像
            </Button>
            <Button
              onClick={() => {
                select(profile.id);
                setProfile(null);
                onNavigate("benchmarks");
              }}
            >
              查看对标账号
            </Button>
          </div>
        </Panel>
      ) : null}
      {editing !== undefined ? (
        <PersonaForm
          persona={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => {
            setEditing(undefined);
            void reload().then(() => select(saved.id));
            setNotice("画像已保存");
          }}
        />
      ) : null}
      {accountForm !== undefined ? (
        <AccountEditor
          account={accountForm ?? undefined}
          onClose={() => setAccountForm(undefined)}
          onSaved={() => {
            setAccountForm(undefined);
            void load();
            setNotice("账号已保存");
          }}
        />
      ) : null}
      {removing ? (
        <Panel
          title="解除账号关联"
          onClose={() => setRemoving(null)}
        >
          <p className="ui-body-copy">
            确认解除「{removing.displayName}」与当前画像的关联？（不会退出系统里的平台登录态。）
          </p>
          <div className="ui-form-footer">
            <Button onClick={() => setRemoving(null)}>取消</Button>
            <Button variant="danger" onClick={() => void remove()}>
              解除关联
            </Button>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
