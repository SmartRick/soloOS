import {
  LibraryRevisionConflictError,
  type LibraryProposalRepository,
  type LibraryRepository,
} from "@maitian/db";
import {
  LIBRARY_STATUSES,
  type LibraryProposal,
  type LibraryProposalPatch,
  type LibraryProposalStatus,
} from "@maitian/shared";

export type LibraryProposalErrorCode =
  | "not_found"
  | "invalid_state"
  | "invalid_patch";

export class LibraryProposalError extends Error {
  constructor(
    readonly code: LibraryProposalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "LibraryProposalError";
  }
}

const PATCH_LABELS: Record<keyof LibraryProposalPatch, string> = {
  title: "标题",
  angle: "创作角度",
  body: "正文",
  notes: "来源与备注",
  tags: "标签",
  status: "创作进度",
  folderId: "文件夹",
};

const PATCH_KEYS = Object.keys(PATCH_LABELS) as Array<
  keyof LibraryProposalPatch
>;

function text(
  value: unknown,
  field: string,
  max: number,
  trim = false,
): string {
  if (typeof value !== "string")
    throw new LibraryProposalError("invalid_patch", `${field}必须是文本`);
  const next = trim ? value.trim() : value;
  if (next.length > max)
    throw new LibraryProposalError(
      "invalid_patch",
      `${field}超过 ${max} 字上限`,
    );
  return next;
}

function normalizePatch(raw: unknown): LibraryProposalPatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new LibraryProposalError("invalid_patch", "建议内容必须是对象");
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    if (!(PATCH_KEYS as string[]).includes(key))
      throw new LibraryProposalError(
        "invalid_patch",
        `建议不支持修改 ${key}；只能改${PATCH_KEYS.map((item) => PATCH_LABELS[item]).join("、")}`,
      );
  }

  const patch: LibraryProposalPatch = {};
  if (source.title !== undefined) {
    const title = text(source.title, "标题", 200, true);
    if (!title)
      throw new LibraryProposalError("invalid_patch", "标题不能为空");
    patch.title = title;
  }
  if (source.angle !== undefined)
    patch.angle = text(source.angle, "创作角度", 1000, true);
  if (source.body !== undefined)
    patch.body = text(source.body, "正文", 200000);
  if (source.notes !== undefined)
    patch.notes = text(source.notes, "来源与备注", 200000);
  if (source.tags !== undefined) {
    if (!Array.isArray(source.tags))
      throw new LibraryProposalError("invalid_patch", "标签必须是数组");
    if (source.tags.length > 30)
      throw new LibraryProposalError("invalid_patch", "标签最多 30 个");
    const tags = source.tags
      .map((tag) => text(tag, "标签", 40, true))
      .filter(Boolean);
    patch.tags = Array.from(new Set(tags));
  }
  if (source.status !== undefined) {
    if (
      typeof source.status !== "string" ||
      !(LIBRARY_STATUSES as readonly string[]).includes(source.status)
    )
      throw new LibraryProposalError(
        "invalid_patch",
        "创作进度只能是待整理、创作中、已完成或已归档",
      );
    patch.status = source.status as LibraryProposalPatch["status"];
  }
  if (source.folderId !== undefined) {
    if (source.folderId === null) patch.folderId = null;
    else if (
      typeof source.folderId === "number" &&
      Number.isInteger(source.folderId) &&
      source.folderId > 0
    )
      patch.folderId = source.folderId;
    else
      throw new LibraryProposalError(
        "invalid_patch",
        "文件夹 ID 必须是正整数或 null",
      );
  }

  if (!Object.keys(patch).length)
    throw new LibraryProposalError("invalid_patch", "建议没有可修改的字段");
  return patch;
}

function fallbackSummary(patch: LibraryProposalPatch): string {
  const labels = (Object.keys(patch) as Array<keyof LibraryProposalPatch>)
    .map((key) => PATCH_LABELS[key])
    .join("、");
  return `建议修改${labels}`;
}

export class LibraryProposalService {
  constructor(
    private readonly library: LibraryRepository,
    private readonly proposals: LibraryProposalRepository,
  ) {}

  list(
    personaId: string,
    options: { itemId?: number; status?: LibraryProposalStatus } = {},
  ): LibraryProposal[] {
    return this.proposals.list(personaId, options);
  }

  create(input: {
    personaId: string;
    itemId: number;
    baseRevision?: number;
    summary?: string;
    patch: unknown;
  }): LibraryProposal {
    const item = this.ownedItem(input.personaId, input.itemId);
    const baseRevision = input.baseRevision ?? item.revision;
    if (!Number.isInteger(baseRevision) || baseRevision < 0)
      throw new LibraryProposalError(
        "invalid_patch",
        "基线版本号必须是非负整数",
      );
    if (baseRevision !== item.revision)
      throw new LibraryRevisionConflictError(
        item.id,
        baseRevision,
        item.revision,
      );

    const patch = normalizePatch(input.patch);
    if (patch.folderId != null) {
      const folder = this.library.getFolder(patch.folderId);
      if (!folder || folder.personaId !== input.personaId)
        throw new LibraryProposalError(
          "invalid_patch",
          "文件夹不存在或不属于当前画像",
        );
    }

    const summary =
      (input.summary ?? "").trim().slice(0, 500) || fallbackSummary(patch);
    const duplicate = this.proposals
      .listPending(input.personaId, item.id)
      .find(
        (proposal) =>
          proposal.baseRevision === baseRevision &&
          JSON.stringify(proposal.patch) === JSON.stringify(patch),
      );
    if (duplicate) return duplicate;

    if (this.proposals.countForItem(item.id) >= 5)
      throw new LibraryProposalError(
        "invalid_state",
        "这条内容已有 5 条待确认建议，请先在内容库处理",
      );

    return this.proposals.create({
      personaId: input.personaId,
      itemId: item.id,
      baseRevision,
      patch,
      summary,
    });
  }

  apply(
    personaId: string,
    proposalId: number,
    options: { force?: boolean } = {},
  ): {
    proposal: LibraryProposal;
    item: NonNullable<ReturnType<LibraryRepository["get"]>>;
    discardedOthers: number;
  } {
    const proposal = this.ownedProposal(personaId, proposalId);
    if (proposal.status !== "pending")
      throw new LibraryProposalError(
        "invalid_state",
        `这条建议已经${proposal.status === "applied" ? "应用" : "被忽略"}`,
      );
    const item = this.ownedItem(personaId, proposal.itemId);
    if (item.revision !== proposal.baseRevision && !options.force)
      throw new LibraryRevisionConflictError(
        item.id,
        proposal.baseRevision,
        item.revision,
      );
    if (proposal.patch.folderId != null) {
      const folder = this.library.getFolder(proposal.patch.folderId);
      if (!folder || folder.personaId !== personaId)
        throw new LibraryProposalError(
          "invalid_patch",
          "建议引用的文件夹已不存在，请忽略后让 Agent 重新提交",
        );
    }

    const updated = this.library.update(item.id, proposal.patch, {
      expectedRevision: item.revision,
      source: "agent-proposal",
    });
    if (!updated)
      throw new LibraryProposalError("not_found", "内容不存在");

    const applied = this.proposals.mark(proposal.id, "applied");
    if (!applied)
      throw new LibraryProposalError("not_found", "建议不存在");
    const discardedOthers = this.proposals.discardOthers(
      proposal.itemId,
      proposal.id,
    );
    return { proposal: applied, item: updated, discardedOthers };
  }

  discard(personaId: string, proposalId: number): LibraryProposal {
    const proposal = this.ownedProposal(personaId, proposalId);
    if (proposal.status !== "pending")
      throw new LibraryProposalError(
        "invalid_state",
        `这条建议已经${proposal.status === "applied" ? "应用" : "被忽略"}`,
      );
    const discarded = this.proposals.mark(proposal.id, "discarded");
    if (!discarded)
      throw new LibraryProposalError("not_found", "建议不存在");
    return discarded;
  }

  private ownedItem(personaId: string, itemId: number) {
    const item = this.library.get(itemId);
    if (!item || item.personaId !== personaId)
      throw new LibraryProposalError(
        "not_found",
        "内容不存在或不属于当前画像",
      );
    return item;
  }

  private ownedProposal(
    personaId: string,
    proposalId: number,
  ): LibraryProposal {
    const proposal = this.proposals.get(proposalId);
    if (!proposal || proposal.personaId !== personaId)
      throw new LibraryProposalError(
        "not_found",
        "建议不存在或不属于当前画像",
      );
    return proposal;
  }
}
