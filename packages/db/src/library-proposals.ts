import type {
  LibraryProposal,
  LibraryProposalPatch,
  LibraryProposalStatus,
} from "@maitian/shared";
import { asString, nowIso, parseJson, type DB, type Row } from "./helpers.js";

function map(row: Row): LibraryProposal {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    itemId: Number(row.item_id),
    baseRevision: Number(row.base_revision ?? 0),
    patch: parseJson<LibraryProposalPatch>(row.patch_json, {}),
    summary: asString(row.summary),
    status: asString(row.status, "pending") as LibraryProposalStatus,
    createdAt: asString(row.created_at),
    appliedAt: row.applied_at == null ? null : asString(row.applied_at),
  };
}

export class LibraryProposalRepository {
  constructor(private readonly db: DB) {}

  create(input: {
    personaId: string;
    itemId: number;
    baseRevision: number;
    patch: LibraryProposalPatch;
    summary: string;
  }): LibraryProposal {
    const result = this.db
      .prepare(
        `INSERT INTO library_proposals
          (persona_id, item_id, base_revision, patch_json, summary, status, created_at)
         VALUES (?,?,?,?,?, 'pending', ?)`,
      )
      .run(
        input.personaId,
        input.itemId,
        input.baseRevision,
        JSON.stringify(input.patch),
        input.summary,
        nowIso(),
      );
    return this.get(Number(result.lastInsertRowid)) as LibraryProposal;
  }

  get(id: number): LibraryProposal | null {
    const row = this.db
      .prepare("SELECT * FROM library_proposals WHERE id=?")
      .get(id) as Row | undefined;
    return row ? map(row) : null;
  }

  list(
    personaId: string,
    options: { itemId?: number; status?: LibraryProposalStatus } = {},
  ): LibraryProposal[] {
    const params: Array<string | number> = [personaId];
    const where = ["persona_id=?"];
    if (options.itemId != null) {
      where.push("item_id=?");
      params.push(options.itemId);
    }
    if (options.status) {
      where.push("status=?");
      params.push(options.status);
    }
    return (
      this.db
        .prepare(
          `SELECT * FROM library_proposals WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC`,
        )
        .all(...params) as Row[]
    ).map(map);
  }

  listPending(personaId: string, itemId?: number): LibraryProposal[] {
    return this.list(personaId, {
      status: "pending",
      itemId,
    });
  }

  mark(id: number, status: LibraryProposalStatus): LibraryProposal | null {
    this.db
      .prepare(
        "UPDATE library_proposals SET status=?, applied_at=? WHERE id=?",
      )
      .run(status, status === "applied" ? nowIso() : null, id);
    return this.get(id);
  }

  discardOthers(itemId: number, keepId: number): number {
    const result = this.db
      .prepare(
        `UPDATE library_proposals
            SET status='discarded', applied_at=NULL
          WHERE item_id=? AND id<>? AND status='pending'`,
      )
      .run(itemId, keepId);
    return Number(result.changes);
  }

  countForItem(itemId: number): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM library_proposals WHERE item_id=? AND status='pending'",
      )
      .get(itemId) as { n?: number } | undefined;
    return Number(row?.n ?? 0);
  }
}
