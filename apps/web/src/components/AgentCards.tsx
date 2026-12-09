import { useState } from "react";
import { useNavigate } from "react-router";
import {
  PLATFORM_LABELS,
  PUBLISH_PLATFORM_LABELS,
  type AgentCard,
  type AgentChoiceCard,
  type AgentCollectionCard,
  type AgentCollectionCardItem,
  type AgentLinkAnalysisCard,
  type AgentReference,
  type Platform,
  type PublishPlatform,
} from "@maitian/shared";
import {
  ArrowRightIcon,
  ArrowSquareOutIcon,
  AtIcon,
  BookmarkSimpleIcon,
  CalendarBlankIcon,
  CaretDownIcon,
  CaretUpIcon,
  CheckCircleIcon,
  CheckIcon,
  FilmSlateIcon,
  FireIcon,
  LightbulbIcon,
  NotePencilIcon,
  PaperPlaneTiltIcon,
  SparkleIcon,
  UserCircleIcon,
  UsersThreeIcon,
  VideoCameraIcon,
} from "@phosphor-icons/react";
import { LegacyLogo } from "./LegacyLogo";
import { Button, formatNumber } from "./ui";

const STAGE_LABEL: Record<string, string> = {
  saved: "已收藏",
  scripting: "写稿中",
  used: "已用过",
  archived: "已归档",
};

const INSIGHT_LABEL: Record<string, string> = {
  rule: "规律",
  pattern: "规律",
  hypothesis: "假设",
  angle: "角度",
  audience: "受众",
  pitfall: "避坑",
  note: "笔记",
};

const TASK_STATE_CLASS: Record<string, string> = {
  published: "ok",
  scheduled: "sch",
  awaiting_user: "todo",
  filled: "todo",
  failed: "bad",
  not_logged_in: "bad",
  planned: "plan",
};

function labelPlatform(raw: string): string {
  const base = raw.includes("@") ? raw.split("@")[0]! : raw;
  const suffix = raw.includes("@") ? ` · ${raw.split("@").slice(1).join("@")}` : "";
  return (
    (PLATFORM_LABELS[base as Platform] ??
      PUBLISH_PLATFORM_LABELS[base as PublishPlatform] ??
      base) + suffix
  );
}

function logoPlatform(raw: string): string {
  const base = raw.includes("@") ? raw.split("@")[0]! : raw;
  return base === "xiaohongshu" ? "xhs" : base;
}

function shortDay(raw?: string | null): string {
  if (!raw) return "";
  return raw.replace("T", " ").slice(0, 16).replace(" 00:00", "");
}

function MetricRow({
  metrics,
}: {
  metrics?: {
    views?: number | null;
    likes?: number | null;
    comments?: number | null;
    favorites?: number | null;
    shares?: number | null;
  };
}) {
  if (!metrics) return null;
  const cells = [
    metrics.views != null ? { label: "播放", value: formatNumber(metrics.views) } : null,
    metrics.likes != null ? { label: "赞", value: formatNumber(metrics.likes) } : null,
    metrics.favorites != null ? { label: "藏", value: formatNumber(metrics.favorites) } : null,
    metrics.comments != null ? { label: "评", value: formatNumber(metrics.comments) } : null,
    metrics.shares != null ? { label: "转", value: formatNumber(metrics.shares) } : null,
  ].filter((c): c is { label: string; value: string } => c !== null);
  if (!cells.length) return null;
  return (
    <div className="ac-metrics">
      {cells.map((cell) => (
        <span key={cell.label}>
          <b>{cell.value}</b>
          <small>{cell.label}</small>
        </span>
      ))}
    </div>
  );
}

export interface AgentChoiceAnswerItem {
  cardId: string;
  selectedIds: string[];
  selectedLabels: string[];
  customText?: string;
}

export interface AgentCardActions {
  disabled?: boolean;
  onAnswerChoices: (
    answers: AgentChoiceAnswerItem[],
    replyText: string,
  ) => void;
  onQuoteReference: (reference: AgentReference) => void;
  onQuickPrompt: (text: string, references?: AgentReference[]) => void;
  onSwitchPersona: (personaId: string) => void;
}

function ChoiceCardView({
  card,
  actions,
}: {
  card: AgentChoiceCard;
  actions: AgentCardActions;
}) {
  const [selected, setSelected] = useState<string[]>(
    card.answered?.selectedIds ?? [],
  );
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState(card.answered?.customText ?? "");
  const isAnswered = Boolean(card.answered);
  const locked = isAnswered || Boolean(actions.disabled);

  const toggle = (id: string) => {
    if (locked) return;
    if (card.mode === "single") {
      const opt = card.options.find((o) => o.id === id);
      if (!opt) return;
      const reply = opt.value?.trim() || opt.label;
      actions.onAnswerChoices(
        [
          {
            cardId: card.id,
            selectedIds: [opt.id],
            selectedLabels: [opt.label],
          },
        ],
        reply,
      );
      return;
    }
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const submitMultiOrCustom = () => {
    if (locked) return;
    const chosen = card.options.filter((o) => selected.includes(o.id));
    const trimmedCustom = customText.trim();
    if (!chosen.length && !trimmedCustom) return;
    const parts = chosen.map((o) => o.value?.trim() || o.label);
    if (trimmedCustom) parts.push(trimmedCustom);
    actions.onAnswerChoices(
      [
        {
          cardId: card.id,
          selectedIds: chosen.map((o) => o.id),
          selectedLabels: chosen.map((o) => o.label),
          ...(trimmedCustom ? { customText: trimmedCustom } : {}),
        },
      ],
      parts.join("；"),
    );
  };

  return (
    <div className={`ac-card ac-choice${isAnswered ? " is-answered" : ""}`}>
      <div className="ac-choice-head">
        <span className="ac-choice-eyebrow">
          <SparkleIcon size={12} weight="fill" />
          {isAnswered
            ? "已完成选择"
            : card.mode === "multi"
              ? "可多选 · 请选择"
              : "请点选一项"}
        </span>
        <h4>{card.question}</h4>
        {card.hint ? <p>{card.hint}</p> : null}
      </div>

      <div className={`ac-choice-grid${card.options.length <= 2 ? " is-two" : ""}`}>
        {card.options.map((opt) => {
          const isPicked = isAnswered
            ? card.answered!.selectedIds.includes(opt.id)
            : selected.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              disabled={locked}
              className={`ac-choice-opt${isPicked ? " is-picked" : ""}${opt.recommended ? " is-rec" : ""}`}
              onClick={() => toggle(opt.id)}
            >
              <span
                className={`ac-choice-check${card.mode === "single" ? " is-radio" : ""}`}
                aria-hidden="true"
              >
                {isPicked ? <CheckIcon size={11} weight="bold" /> : null}
              </span>
              <span className="ac-choice-opt-body">
                <span className="ac-choice-opt-top">
                  <strong>{opt.label}</strong>
                  {opt.recommended ? (
                    <em className="ac-tag is-accent">推荐</em>
                  ) : null}
                  {opt.badge ? <em className="ac-tag">{opt.badge}</em> : null}
                </span>
                {opt.description ? <small>{opt.description}</small> : null}
              </span>
            </button>
          );
        })}
      </div>

      {isAnswered ? (
        <div className="ac-choice-summary">
          <CheckCircleIcon size={14} weight="fill" />
          <span>
            已选：
            {[
              ...card.answered!.selectedLabels,
              ...(card.answered!.customText ? [card.answered!.customText] : []),
            ].join(" · ")}
          </span>
        </div>
      ) : (
        <div className="ac-choice-foot">
          {card.allowCustom !== false ? (
            customOpen || card.mode === "multi" ? (
              <div className="ac-choice-custom">
                <input
                  className="ops-form-input"
                  style={{ height: 32, fontSize: 12, flex: "1 1 200px" }}
                  placeholder={card.customPlaceholder || "其他想法或补充说明…"}
                  value={customText}
                  disabled={locked}
                  onChange={(e) => setCustomText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      submitMultiOrCustom();
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="primary"
                  disabled={locked || (!selected.length && !customText.trim())}
                  onClick={submitMultiOrCustom}
                >
                  <PaperPlaneTiltIcon size={13} />
                  {card.submitLabel || (card.mode === "multi" ? "确认选择" : "发送")}
                </Button>
              </div>
            ) : (
              <button
                type="button"
                className="ui-text-button"
                style={{ fontSize: 11.5 }}
                disabled={locked}
                onClick={() => setCustomOpen(true)}
              >
                + 自定义 / 补充其他选项
              </button>
            )
          ) : card.mode === "multi" ? (
            <Button
              size="sm"
              variant="primary"
              disabled={locked || !selected.length}
              onClick={submitMultiOrCustom}
            >
              {card.submitLabel || `确认选择（${selected.length}）`}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

type GroupCardDraft = {
  selectedIds: string[];
  customText: string;
  customOpen: boolean;
};

export function ChoiceCardGroupView({
  cards,
  actions,
}: {
  cards: AgentChoiceCard[];
  actions: AgentCardActions;
}) {
  const [drafts, setDrafts] = useState<Record<string, GroupCardDraft>>({});

  if (!cards.length) return null;
  if (cards.length === 1) {
    return <ChoiceCardView card={cards[0]!} actions={actions} />;
  }

  const getDraft = (card: AgentChoiceCard): GroupCardDraft =>
    drafts[card.id] ?? {
      selectedIds: card.answered?.selectedIds ?? [],
      customText: card.answered?.customText ?? "",
      customOpen: false,
    };

  const updateDraft = (
    card: AgentChoiceCard,
    updater: (prev: GroupCardDraft) => GroupCardDraft,
  ) => {
    setDrafts((prev) => {
      const current = prev[card.id] ?? {
        selectedIds: card.answered?.selectedIds ?? [],
        customText: card.answered?.customText ?? "",
        customOpen: false,
      };
      return { ...prev, [card.id]: updater(current) };
    });
  };

  const isCardComplete = (card: AgentChoiceCard): boolean => {
    if (card.answered) return true;
    const d = getDraft(card);
    return d.selectedIds.length > 0 || d.customText.trim().length > 0;
  };

  const total = cards.length;
  const pendingCards = cards.filter((c) => !c.answered);
  const allAnswered = pendingCards.length === 0;
  const doneCount = cards.filter(isCardComplete).length;
  const missingNums = cards
    .map((card, idx) => (isCardComplete(card) ? null : idx + 1))
    .filter((n): n is number => n !== null);
  const allReady = !allAnswered && missingNums.length === 0;
  const globalDisabled = Boolean(actions.disabled);

  const toggleOption = (card: AgentChoiceCard, optionId: string) => {
    if (globalDisabled || card.answered) return;
    updateDraft(card, (prev) => {
      if (card.mode === "single") {
        // Never auto-submit in a multi-question card; allow deselecting if switching to custom text
        const nextIds = prev.selectedIds[0] === optionId ? [] : [optionId];
        return { ...prev, selectedIds: nextIds };
      }
      const exists = prev.selectedIds.includes(optionId);
      return {
        ...prev,
        selectedIds: exists
          ? prev.selectedIds.filter((id) => id !== optionId)
          : [...prev.selectedIds, optionId],
      };
    });
  };

  const submitAll = () => {
    if (globalDisabled || !allReady) return;
    const answers: AgentChoiceAnswerItem[] = [];
    const replyLines: string[] = [];
    cards.forEach((card, idx) => {
      if (card.answered) return;
      const d = getDraft(card);
      const chosen = card.options.filter((o) => d.selectedIds.includes(o.id));
      const trimmedCustom = d.customText.trim();
      if (!chosen.length && !trimmedCustom) return;
      answers.push({
        cardId: card.id,
        selectedIds: chosen.map((o) => o.id),
        selectedLabels: chosen.map((o) => o.label),
        ...(trimmedCustom ? { customText: trimmedCustom } : {}),
      });
      const parts = chosen.map((o) => o.value?.trim() || o.label);
      if (trimmedCustom) parts.push(trimmedCustom);
      const qTitle = card.question.replace(/[：:]\s*$/, "");
      replyLines.push(`${idx + 1}. ${qTitle}：${parts.join("；")}`);
    });
    if (!answers.length) return;
    actions.onAnswerChoices(answers, replyLines.join("\n"));
  };

  return (
    <div
      className={`ac-card ac-choice is-group${allAnswered ? " is-answered" : ""}`}
      data-choice-count={total}
    >
      <div className="ac-choice-group-bar">
        <span className="ac-choice-eyebrow" style={{ marginBottom: 0 }}>
          <SparkleIcon size={12} weight="fill" />
          {allAnswered
            ? `已全部完成选择（共 ${total} 题）`
            : `共 ${total} 个问题 · 全部选完后点击下方提交`}
        </span>
        <span
          className={`ac-choice-progress${allAnswered || allReady ? " is-ready" : ""}`}
        >
          {allAnswered ? "已提交" : `已选 ${doneCount} / ${total}`}
        </span>
      </div>

      <div className="ac-choice-sections">
        {cards.map((card, idx) => {
          const isAnswered = Boolean(card.answered);
          const locked = isAnswered || globalDisabled;
          const draft = getDraft(card);
          const complete = isCardComplete(card);
          return (
            <div
              key={card.id}
              className={`ac-choice-section${isAnswered ? " is-answered" : ""}${complete && !isAnswered ? " is-picked-section" : ""}`}
              data-choice-id={card.id}
            >
              <div className="ac-choice-sec-head">
                <span
                  className={`ac-choice-num${complete ? " is-done" : ""}`}
                  aria-hidden="true"
                >
                  {complete ? <CheckIcon size={11} weight="bold" /> : idx + 1}
                </span>
                <div className="ac-choice-head" style={{ flex: 1, minWidth: 0 }}>
                  <div className="ac-choice-sec-title">
                    <h4>{card.question}</h4>
                    <em className="ac-tag">
                      {card.mode === "multi" ? "多选" : "单选"}
                    </em>
                  </div>
                  {card.hint ? <p>{card.hint}</p> : null}
                </div>
              </div>

              <div
                className={`ac-choice-grid${card.options.length <= 2 ? " is-two" : ""}`}
              >
                {card.options.map((opt) => {
                  const isPicked = isAnswered
                    ? card.answered!.selectedIds.includes(opt.id)
                    : draft.selectedIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={locked}
                      aria-pressed={isPicked}
                      className={`ac-choice-opt${isPicked ? " is-picked" : ""}${opt.recommended ? " is-rec" : ""}`}
                      onClick={() => toggleOption(card, opt.id)}
                    >
                      <span
                        className={`ac-choice-check${card.mode === "single" ? " is-radio" : ""}`}
                        aria-hidden="true"
                      >
                        {isPicked ? <CheckIcon size={11} weight="bold" /> : null}
                      </span>
                      <span className="ac-choice-opt-body">
                        <span className="ac-choice-opt-top">
                          <strong>{opt.label}</strong>
                          {opt.recommended ? (
                            <em className="ac-tag is-accent">推荐</em>
                          ) : null}
                          {opt.badge ? (
                            <em className="ac-tag">{opt.badge}</em>
                          ) : null}
                        </span>
                        {opt.description ? <small>{opt.description}</small> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              {isAnswered ? (
                <div className="ac-choice-summary">
                  <CheckCircleIcon size={14} weight="fill" />
                  <span>
                    已选：
                    {[
                      ...card.answered!.selectedLabels,
                      ...(card.answered!.customText
                        ? [card.answered!.customText]
                        : []),
                    ].join(" · ")}
                  </span>
                </div>
              ) : card.allowCustom !== false ? (
                draft.customOpen || card.mode === "multi" ? (
                  <div className="ac-choice-custom">
                    <input
                      className="ops-form-input"
                      style={{ height: 32, fontSize: 12, flex: "1 1 200px" }}
                      placeholder={
                        card.customPlaceholder || "其他想法或补充说明…"
                      }
                      value={draft.customText}
                      disabled={locked}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateDraft(card, (prev) => ({
                          ...prev,
                          customText: val,
                        }));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && allReady) {
                          e.preventDefault();
                          submitAll();
                        }
                      }}
                    />
                  </div>
                ) : (
                  <div>
                    <button
                      type="button"
                      className="ui-text-button"
                      style={{ fontSize: 11.5 }}
                      disabled={locked}
                      onClick={() =>
                        updateDraft(card, (prev) => ({
                          ...prev,
                          customOpen: true,
                        }))
                      }
                    >
                      + 自定义 / 补充其他选项
                    </button>
                  </div>
                )
              ) : null}
            </div>
          );
        })}
      </div>

      {allAnswered ? (
        <div className="ac-choice-group-foot is-done">
          <div className="ac-choice-summary">
            <CheckCircleIcon size={14} weight="fill" />
            <span>已提交全部 {total} 个问题的选择</span>
          </div>
        </div>
      ) : (
        <div className="ac-choice-group-foot">
          <span className={`ac-choice-foot-hint${allReady ? " is-ready" : ""}`}>
            {allReady ? (
              <>
                <CheckCircleIcon size={14} weight="fill" />
                已选完全部 {total} 题，可以提交
              </>
            ) : (
              <>请先完成第 {missingNums.join("、")} 题</>
            )}
          </span>
          <Button
            size="sm"
            variant="primary"
            disabled={globalDisabled || !allReady}
            onClick={submitAll}
          >
            <PaperPlaneTiltIcon size={13} />
            {pendingCards.length < total
              ? `提交剩余选择（${pendingCards.length}）`
              : `提交全部选择（${doneCount}/${total}）`}
          </Button>
        </div>
      )}
    </div>
  );
}

function EntityCard({
  item,
  actions,
}: {
  item: AgentCollectionCardItem;
  actions: AgentCardActions;
}) {
  const navigate = useNavigate();

  if (item.kind === "library") {
    const ref: AgentReference = {
      type: "library",
      id: String(item.id),
      label: item.title,
      meta: STAGE_LABEL[item.status] ?? item.status,
    };
    return (
      <article className="ac-item ac-lib">
        <div className="ac-item-top">
          <span className="ac-kind is-library">
            <NotePencilIcon size={12} weight="duotone" /> 内容库
          </span>
          <span className="ac-tag">{STAGE_LABEL[item.status] ?? item.status}</span>
          {item.folderName ? <span className="ac-tag">{item.folderName}</span> : null}
          {item.revision != null ? (
            <span className="ac-meta-right">r{item.revision}</span>
          ) : null}
        </div>
        <div className="ac-item-media-row">
          {item.coverUrl ? (
            <img className="ac-thumb" src={item.coverUrl} alt="" loading="lazy" />
          ) : null}
          <div className="ac-item-text">
            <h5 title={item.title}>{item.title}</h5>
            {item.snippet ? <p className="ac-snippet">{item.snippet}</p> : null}
          </div>
        </div>
        {item.reason ? <div className="ac-reason">{item.reason}</div> : null}
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate(`/library?item=${item.id}`)}
          >
            打开编辑 <ArrowRightIcon size={11} />
          </button>
          <button
            type="button"
            className="ac-act"
            onClick={() => actions.onQuoteReference(ref)}
          >
            <AtIcon size={11} /> 引用追问
          </button>
        </div>
      </article>
    );
  }

  if (item.kind === "benchmark") {
    const ref: AgentReference = {
      type: "benchmark",
      id: String(item.id),
      label: item.name,
      meta: labelPlatform(item.platform),
    };
    return (
      <article className="ac-item ac-bm">
        <div className="ac-bm-head">
          {item.avatarUrl ? (
            <img className="ac-avatar" src={item.avatarUrl} alt="" loading="lazy" />
          ) : (
            <span className="ac-avatar-fallback">{item.name.slice(0, 1)}</span>
          )}
          <div className="ac-bm-title">
            <div className="ac-bm-name">
              <strong title={item.name}>{item.name}</strong>
              <LegacyLogo platform={logoPlatform(item.platform)} size={14} />
            </div>
            <small>
              {labelPlatform(item.platform)}
              {item.followers != null ? ` · ${formatNumber(item.followers)} 粉丝` : ""}
              {item.postCount != null ? ` · ${item.postCount} 条作品` : ""}
            </small>
          </div>
          {item.tier && item.tier !== "unknown" ? (
            <span className="ac-tag">{item.tier}</span>
          ) : null}
        </div>
        {item.tags?.length ? (
          <div className="ac-tags">
            {item.tags.slice(0, 5).map((tag) => (
              <span className="ac-tag" key={tag}>
                #{tag}
              </span>
            ))}
          </div>
        ) : null}
        {item.reason ? (
          <div className="ac-reason">{item.reason}</div>
        ) : item.note ? (
          <p className="ac-snippet">{item.note}</p>
        ) : null}
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate("/benchmarks")}
          >
            查看对标 <ArrowRightIcon size={11} />
          </button>
          <button
            type="button"
            className="ac-act"
            onClick={() => actions.onQuoteReference(ref)}
          >
            <AtIcon size={11} /> 引用分析
          </button>
          {item.url ? (
            <a
              className="ac-act"
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              主页 <ArrowSquareOutIcon size={11} />
            </a>
          ) : null}
        </div>
      </article>
    );
  }

  if (item.kind === "post") {
    const ref: AgentReference = {
      type: "post",
      id: `${item.platform}:${item.postId}`,
      label: item.title,
      meta: labelPlatform(item.platform),
    };
    return (
      <article className="ac-item ac-post">
        <div className="ac-item-top">
          <span className="ac-kind is-post">
            <FireIcon size={12} weight="duotone" /> {labelPlatform(item.platform)}
          </span>
          {item.badge ? <span className="ac-tag is-accent">{item.badge}</span> : null}
          {item.publishedAt ? (
            <span className="ac-meta-right">{item.publishedAt.slice(0, 10)}</span>
          ) : null}
        </div>
        <div className="ac-item-media-row">
          {item.coverUrl ? (
            <img className="ac-thumb" src={item.coverUrl} alt="" loading="lazy" />
          ) : null}
          <div className="ac-item-text">
            <h5 title={item.title}>{item.title}</h5>
            {item.authorName ? <small className="ac-sub">作者：{item.authorName}</small> : null}
            <MetricRow metrics={item.metrics} />
          </div>
        </div>
        {item.reason ? <div className="ac-reason">{item.reason}</div> : null}
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            disabled={actions.disabled}
            onClick={() =>
              actions.onQuickPrompt(
                `把 @${item.title} 存入内容库，并帮我写一条切入角度建议`,
                [ref],
              )
            }
          >
            <BookmarkSimpleIcon size={11} /> 存内容库
          </button>
          <button
            type="button"
            className="ac-act"
            onClick={() => actions.onQuoteReference(ref)}
          >
            <AtIcon size={11} /> 引用
          </button>
          {item.url ? (
            <a
              className="ac-act"
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              原帖 <ArrowSquareOutIcon size={11} />
            </a>
          ) : null}
        </div>
      </article>
    );
  }

  if (item.kind === "account_work") {
    const ref: AgentReference = {
      type: "account_work",
      id: `${item.platform}:${item.videoId}`,
      label: item.title,
      meta: labelPlatform(item.platform),
    };
    return (
      <article className="ac-item ac-work">
        <div className="ac-item-top">
          <span className="ac-kind is-account_work">
            <VideoCameraIcon size={12} weight="duotone" /> {labelPlatform(item.platform)}
          </span>
          {item.publishedAt ? (
            <span className="ac-meta-right">{item.publishedAt.slice(0, 10)}</span>
          ) : null}
        </div>
        <h5 title={item.title}>{item.title}</h5>
        <MetricRow metrics={item.metrics} />
        {item.reason ? <div className="ac-reason">{item.reason}</div> : null}
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            onClick={() => actions.onQuoteReference(ref)}
          >
            <AtIcon size={11} /> 引用复盘
          </button>
          {item.url ? (
            <a
              className="ac-act"
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
            >
              查看作品 <ArrowSquareOutIcon size={11} />
            </a>
          ) : null}
        </div>
      </article>
    );
  }

  if (item.kind === "episode") {
    const ref: AgentReference = {
      type: "episode",
      id: item.id,
      label: item.episode != null ? `第${item.episode}期 ${item.name}` : item.name,
      meta: "发布期数",
    };
    return (
      <article className="ac-item ac-ep">
        <div className="ac-item-top">
          <span className="ac-kind is-episode">
            <FilmSlateIcon size={12} weight="duotone" />
            {item.episode != null ? `第 ${item.episode} 期` : "发布排期"}
          </span>
          {item.schedule ? (
            <span className="ac-meta-right">
              <CalendarBlankIcon size={11} style={{ verticalAlign: "-1px", marginRight: 3 }} />
              {shortDay(item.schedule)}
            </span>
          ) : (
            <span className="ac-meta-right">未定日期</span>
          )}
        </div>
        <h5 title={item.name}>{item.name}</h5>
        <div className="ac-ep-dots">
          {(item.tasks ?? []).map((t) => (
            <span
              key={t.platform}
              className="ac-ep-plat"
              title={`${labelPlatform(t.platform)} · ${t.state}`}
            >
              <i className={`ops-cal-dot ${TASK_STATE_CLASS[t.state] ?? "plan"}`} />
              {labelPlatform(t.platform)}
            </span>
          ))}
        </div>
        {item.totalViews ? (
          <div className="ac-sub">累计播放：{formatNumber(item.totalViews)}</div>
        ) : null}
        {item.reason ? <div className="ac-reason">{item.reason}</div> : null}
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            onClick={() =>
              navigate(`/publishing?view=${encodeURIComponent(`#/ep/${item.id}`)}`)
            }
          >
            查看期数 <ArrowRightIcon size={11} />
          </button>
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate("/calendar")}
          >
            打开日历
          </button>
          <button
            type="button"
            className="ac-act"
            onClick={() => actions.onQuoteReference(ref)}
          >
            <AtIcon size={11} /> 引用
          </button>
        </div>
      </article>
    );
  }

  if (item.kind === "persona") {
    const followersRange =
      item.targetFollowersMin != null || item.targetFollowersMax != null
        ? `${item.targetFollowersMin != null ? formatNumber(item.targetFollowersMin) : "0"} – ${item.targetFollowersMax != null ? formatNumber(item.targetFollowersMax) : "不限"}`
        : "";
    return (
      <article className="ac-item ac-persona">
        <div className="ac-item-top">
          <span className="ac-kind is-persona">
            <UserCircleIcon size={13} weight="duotone" />
            {item.action === "created"
              ? "新建画像"
              : item.action === "updated"
                ? "已更新画像"
                : "创作画像"}
          </span>
          {item.vertical ? <span className="ac-tag">{item.vertical}</span> : null}
          {item.cadence ? <span className="ac-meta-right">{item.cadence}</span> : null}
        </div>
        <h5>{item.name}</h5>
        {item.positioning ? <p className="ac-snippet">{item.positioning}</p> : null}
        <div className="ac-kv-grid">
          {item.audience ? (
            <div>
              <small>受众</small>
              <span>{item.audience}</span>
            </div>
          ) : null}
          {item.goal ? (
            <div>
              <small>目标</small>
              <span>{item.goal}</span>
            </div>
          ) : null}
          {item.tone ? (
            <div>
              <small>文风</small>
              <span>{item.tone}</span>
            </div>
          ) : null}
          {followersRange ? (
            <div>
              <small>对标粉丝区间</small>
              <span>{followersRange}</span>
            </div>
          ) : null}
        </div>
        {item.keywords?.length ? (
          <div className="ac-tags">
            {item.keywords.slice(0, 10).map((kw) => (
              <span className="ac-tag" key={kw}>
                {kw}
              </span>
            ))}
          </div>
        ) : null}
        <div className="ac-item-actions">
          <Button
            size="sm"
            variant="primary"
            onClick={() => actions.onSwitchPersona(item.id)}
          >
            切换到此画像
          </Button>
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate("/personas")}
          >
            在画像页查看 <ArrowRightIcon size={11} />
          </button>
        </div>
      </article>
    );
  }

  if (item.kind === "proposal") {
    return (
      <article className="ac-item ac-proposal">
        <div className="ac-item-top">
          <span className="ac-kind is-library">
            <NotePencilIcon size={12} weight="duotone" /> 改稿建议 #{item.id}
          </span>
          <span className="ac-tag is-accent">待确认</span>
        </div>
        <h5>{item.title}</h5>
        <p className="ac-snippet">{item.summary}</p>
        <div className="ac-item-actions">
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate(`/library?item=${item.itemId}`)}
          >
            前往内容库查看 diff 并确认 <ArrowRightIcon size={11} />
          </button>
        </div>
      </article>
    );
  }

  // insight
  const ref: AgentReference = {
    type: "insight",
    id: String(item.id),
    label: item.statement.slice(0, 36),
    meta: INSIGHT_LABEL[item.insightKind] ?? item.insightKind,
  };
  return (
    <article className="ac-item ac-insight">
      <div className="ac-item-top">
        <span className="ac-kind is-insight">
          <LightbulbIcon size={12} weight="duotone" />
          {INSIGHT_LABEL[item.insightKind] ?? item.insightKind}
        </span>
        {item.createdAt ? (
          <span className="ac-meta-right">{item.createdAt.slice(0, 10)}</span>
        ) : null}
      </div>
      <p className="ac-snippet" style={{ color: "var(--t1)" }}>
        {item.statement}
      </p>
      <div className="ac-item-actions">
        <button
          type="button"
          className="ac-act"
          onClick={() => actions.onQuoteReference(ref)}
        >
          <AtIcon size={11} /> 引用延伸
        </button>
      </div>
    </article>
  );
}

function CollectionCardView({
  card,
  actions,
}: {
  card: AgentCollectionCard;
  actions: AgentCardActions;
}) {
  const [expanded, setExpanded] = useState(false);
  const count = card.items.length;
  const collapseLimit = count > 6 ? 4 : count;
  const visible = expanded ? card.items : card.items.slice(0, collapseLimit);

  const resolvedLayout =
    card.layout && card.layout !== "auto"
      ? card.layout
      : count === 1
        ? "single"
        : count === 2
          ? "compare"
          : "grid";

  return (
    <section className="ac-group">
      {card.title || card.subtitle ? (
        <header className="ac-group-head">
          <div>
            {card.title ? <h4>{card.title}</h4> : null}
            {card.subtitle ? <small>{card.subtitle}</small> : null}
          </div>
          {count > 1 ? <span className="ac-count">{count} 项</span> : null}
        </header>
      ) : null}
      <div className={`ac-items is-${resolvedLayout}`}>
        {visible.map((item, idx) => (
          <EntityCard key={`${item.kind}-${idx}`} item={item} actions={actions} />
        ))}
      </div>
      {count > collapseLimit ? (
        <button
          type="button"
          className="ac-expand-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (
            <>
              收起部分内容 <CaretUpIcon size={12} />
            </>
          ) : (
            <>
              展开全部 {count} 项（还有 {count - collapseLimit} 项）{" "}
              <CaretDownIcon size={12} />
            </>
          )}
        </button>
      ) : null}
    </section>
  );
}

function LinkAnalysisCardView({
  card,
  actions,
}: {
  card: AgentLinkAnalysisCard;
  actions: AgentCardActions;
}) {
  const navigate = useNavigate();
  return (
    <section className="ac-card ac-link-card">
      <div className="ac-link-head">
        {card.coverUrl ? (
          <img className="ac-link-cover" src={card.coverUrl} alt="" loading="lazy" />
        ) : null}
        <div className="ac-link-meta">
          <div className="ac-item-top">
            <span className="ac-kind is-post">
              <LegacyLogo platform={logoPlatform(card.platform)} size={13} />
              {labelPlatform(card.platform)} · 链接深度拆解
            </span>
            {card.publishedAt ? (
              <span className="ac-meta-right">{card.publishedAt.slice(0, 10)}</span>
            ) : null}
          </div>
          <h4>{card.title}</h4>
          <div className="ac-sub">
            作者：{card.authorName}
            {card.authorFollowers != null
              ? ` · ${formatNumber(card.authorFollowers)} 粉丝`
              : ""}
            {card.hasTranscript ? " · 含口播转写" : ""}
          </div>
          <MetricRow metrics={card.metrics} />
        </div>
      </div>

      {card.hook ? (
        <div className="ac-link-hook">
          <small>开篇钩子</small>
          <p>“{card.hook}”</p>
        </div>
      ) : null}

      <div className="ac-link-cols">
        {card.whyViral.length ? (
          <div className="ac-link-box">
            <strong>为什么数据好</strong>
            <ul>
              {card.whyViral.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {card.takeaways.length ? (
          <div className="ac-link-box is-good">
            <strong>我们可以怎么学</strong>
            <ul>
              {card.takeaways.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {card.structure?.length ? (
        <div className="ac-link-struct">
          <small>文案 / 内容结构</small>
          <div className="ac-struct-steps">
            {card.structure.map((step, i) => (
              <span key={i}>
                <b>{i + 1}</b>
                {step}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {card.comparison ? (
        <div className="ac-link-cmp">
          <strong>
            对比我方历史作品
            {card.comparison.ownSampleCount > 0
              ? `（已同步 ${card.comparison.ownSampleCount} 条${card.comparison.ownAvgViews != null ? ` · 均播 ${formatNumber(card.comparison.ownAvgViews)}` : ""}）`
              : ""}
          </strong>
          <p>{card.comparison.summary}</p>
        </div>
      ) : null}

      <div className="ac-item-actions" style={{ marginTop: 4 }}>
        {card.inLibraryItemId ? (
          <button
            type="button"
            className="ac-act"
            onClick={() => navigate(`/library?item=${card.inLibraryItemId}`)}
          >
            已在内容库 · 去查看 <ArrowRightIcon size={11} />
          </button>
        ) : (
          <button
            type="button"
            className="ac-act"
            disabled={actions.disabled}
            onClick={() =>
              actions.onQuickPrompt(`帮我把这条链接存入内容库：${card.url}`)
            }
          >
            <BookmarkSimpleIcon size={11} /> 存入内容库
          </button>
        )}
        <button
          type="button"
          className="ac-act"
          disabled={actions.disabled}
          onClick={() =>
            actions.onQuickPrompt(
              `把这条链接的作者「${card.authorName}」加入我的对标账号：${card.url}`,
            )
          }
        >
          <UsersThreeIcon size={11} /> 加作者为对标
        </button>
        {!card.hasTranscript && card.postId ? (
          <button
            type="button"
            className="ac-act"
            disabled={actions.disabled}
            onClick={() =>
              actions.onQuickPrompt(
                `请帮我对 ${card.platform} 作品 ${card.postId} 发起口播转写和逐段拆解`,
              )
            }
          >
            发起口播转写
          </button>
        ) : null}
        <a
          className="ac-act"
          href={card.url}
          target="_blank"
          rel="noreferrer noopener"
        >
          打开原链接 <ArrowSquareOutIcon size={11} />
        </a>
      </div>
    </section>
  );
}

export function AgentCardsStack({
  cards,
  actions,
}: {
  cards?: AgentCard[];
  actions: AgentCardActions;
}) {
  if (!cards?.length) return null;
  const nonChoiceCards = cards.filter((card) => card.type !== "choice");
  const choiceCards = cards.filter(
    (card): card is AgentChoiceCard => card.type === "choice",
  );
  return (
    <div className="ac-stack">
      {nonChoiceCards.map((card) => {
        if (card.type === "link_analysis") {
          return (
            <LinkAnalysisCardView key={card.id} card={card} actions={actions} />
          );
        }
        return (
          <CollectionCardView key={card.id} card={card} actions={actions} />
        );
      })}
      {choiceCards.length ? (
        <ChoiceCardGroupView cards={choiceCards} actions={actions} />
      ) : null}
    </div>
  );
}
