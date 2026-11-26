import { useCallback, useEffect, useState } from "react";
import type { OwnAccount, Persona, Platform } from "@maitian/shared";
import {
  PlusIcon,
  PencilSimpleIcon,
  UserCircleIcon,
  ArrowRightIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { api } from "../api";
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
import { PlatformLogo } from "../components/PlatformLogo";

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
    chromeProfile: account?.chromeProfile ?? "",
    chromePort: account?.chromePort?.toString() ?? "",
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
        displayName: form.displayName,
        uid: form.uid,
        chromeProfile: form.chromeProfile.trim() || null,
        chromePort: form.chromePort ? Number(form.chromePort) : null,
        enabled: form.enabled,
      };
      if (account) await api.updateAccount(current.id, account.id, fields);
      else
        await api.addAccount(current.id, {
          ...fields,
          platform: form.platform,
          chromeProfile: fields.chromeProfile ?? undefined,
          chromePort: fields.chromePort ?? undefined,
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
      title={account ? "编辑平台账号" : "添加平台账号"}
      description="将自己的平台账号归入当前创作画像。"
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
          <Field label="平台">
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
          <Field label="账号名称">
            <Input
              required
              maxLength={80}
              autoFocus
              value={form.displayName}
              onChange={(e) =>
                setForm({ ...form, displayName: e.target.value })
              }
              placeholder="用于区分不同平台账号"
            />
          </Field>
          <Field label="平台 UID">
            <Input
              maxLength={120}
              value={form.uid}
              onChange={(e) => setForm({ ...form, uid: e.target.value })}
              placeholder="平台账号的唯一 ID"
            />
          </Field>
          <details className="ui-advanced">
            <summary>高级连接设置</summary>
            <Field label="独立登录目录">
              <Input
                value={form.chromeProfile}
                onChange={(e) =>
                  setForm({ ...form, chromeProfile: e.target.value })
                }
                placeholder="独立 Chrome 用户目录"
              />
            </Field>
            <Field label="连接端口">
              <Input
                type="number"
                min={1024}
                max={65535}
                value={form.chromePort}
                onChange={(e) =>
                  setForm({ ...form, chromePort: e.target.value })
                }
                placeholder="9333"
              />
            </Field>
          </details>
          <label className="ui-checkbox-label">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
            />
            启用该账号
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
              {busy ? "保存中…" : "保存账号"}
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
  const { personas, current, select, reload } = usePersona();
  const [editing, setEditing] = useState<Persona | null | undefined>(undefined),
    [profile, setProfile] = useState<Persona | null>(null),
    [accounts, setAccounts] = useState<OwnAccount[]>([]),
    [accountForm, setAccountForm] = useState<OwnAccount | null | undefined>(
      undefined,
    ),
    [removing, setRemoving] = useState<OwnAccount | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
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
        <Button variant="primary" onClick={() => setEditing(null)}>
          <PlusIcon size={16} />
          新建画像
        </Button>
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
              <IconButton
                label={"编辑画像：" + persona.name}
                onClick={() => setEditing(persona)}
              >
                <PencilSimpleIcon size={17} />
              </IconButton>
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
      <section className="workspace-section persona-account-section">
        <div className="ui-section-title">
          <h3>
            平台账号 <span>{current?.name}</span>
          </h3>
          <Button
            size="sm"
            disabled={!current}
            onClick={() => setAccountForm(null)}
          >
            <PlusIcon size={15} />
            添加账号
          </Button>
        </div>
        {accounts.length ? (
          <div className="ui-table-wrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th>平台账号</th>
                  <th>平台 UID</th>
                  <th>状态</th>
                  <th>登录目录</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr key={account.id}>
                    <td>
                      <span className="ui-platform-label">
                        <PlatformLogo platform={account.platform} />
                        <strong>
                          {account.displayName ||
                            PLATFORM_LABELS[account.platform]}
                        </strong>
                      </span>
                    </td>
                    <td className="ui-muted">{account.uid || "未填写"}</td>
                    <td>
                      <span
                        className={
                          "tracking-status " + (account.enabled ? "" : "paused")
                        }
                      >
                        {account.enabled ? "已启用" : "已停用"}
                      </span>
                    </td>
                    <td className="ui-muted">
                      {account.chromeProfile ? "独立目录" : "未指定"}
                    </td>
                    <td>
                      <div className="ui-actions">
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
                              label: account.enabled ? "停用账号" : "启用账号",
                              icon: account.enabled ? (
                                <PauseIcon size={16} />
                              ) : (
                                <PlayIcon size={16} />
                              ),
                              action: () => void toggle(account),
                            },
                            {
                              label: "移除账号",
                              icon: <TrashIcon size={16} />,
                              action: () => setRemoving(account),
                              danger: true,
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="当前画像还没有平台账号"
            description="添加自己的平台账号，记录归属和独立登录配置。"
          />
        )}
      </section>
      {profile ? (
        <Panel
          title={profile.name}
          description={profile.vertical}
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
          title="移除平台账号"
          description={removing.displayName}
          onClose={() => setRemoving(null)}
        >
          <p className="ui-body-copy">移除该账号在当前画像中的配置。</p>
          <div className="ui-form-footer">
            <Button onClick={() => setRemoving(null)}>取消</Button>
            <Button variant="danger" onClick={() => void remove()}>
              移除账号
            </Button>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
