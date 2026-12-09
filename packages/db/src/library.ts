import type {
  LibraryFolder,
  LibraryItem,
  LibraryItemInput,
  LibraryStatus,
  LibraryVersion,
  Platform,
  PublishPlatform,
} from "@maitian/shared";
import {
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

export class LibraryRevisionConflictError extends Error {
  constructor(
    readonly itemId: number,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`内容已在其他位置更新（期望版本 ${expected}，当前版本 ${actual}）`);
    this.name = "LibraryRevisionConflictError";
  }
}

function normalizeStatus(value: unknown): LibraryStatus {
  const status = asString(value, "saved");
  if (status === "inbox") return "saved";
  if (status === "selected") return "scripting";
  return status as LibraryStatus;
}

function mapItem(row: Row): LibraryItem {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    kind: asString(row.kind, "inspiration") as LibraryItem["kind"],
    status: normalizeStatus(row.status),
    title: asString(row.title),
    angle: asString(row.angle),
    body: asString(row.body),
    notes: asString(row.notes),
    tags: parseJson<string[]>(row.tags, []),
    targetPlatforms: parseJson<PublishPlatform[]>(row.target_platforms, []),
    platform:
      row.platform == null
        ? null
        : (asString(row.platform) as LibraryItem["platform"]),
    postId: row.post_id == null ? null : asString(row.post_id),
    episodeId: row.episode_id == null ? null : asString(row.episode_id),
    folderId: asNumber(row.folder_id),
    coverUrl: asString(row.cover_url),
    revision: Number(row.revision ?? 0),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapFolder(row: Row): LibraryFolder {
  return {
    id: Number(row.id),
    personaId: asString(row.persona_id),
    name: asString(row.name),
    color: asString(row.color),
    itemCount: Number(row.item_count ?? 0),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapVersion(row: Row): LibraryVersion {
  return {
    id: Number(row.id),
    itemId: Number(row.item_id),
    revision: Number(row.revision),
    title: asString(row.title),
    angle: asString(row.angle),
    body: asString(row.body),
    notes: asString(row.notes),
    status: normalizeStatus(row.status),
    tags: parseJson<string[]>(row.tags, []),
    folderId: asNumber(row.folder_id),
    source: asString(row.source, "user"),
    createdAt: asString(row.created_at),
  };
}

export class LibraryRepository {
  constructor(private readonly db: DB) {}

  create(
    input: Omit<LibraryItemInput, "targetPlatforms"> & {
      targetPlatforms?: PublishPlatform[];
      coverUrl?: string;
    },
  ): LibraryItem {
    if (input.platform && input.postId) {
      const existing = this.findBySource(
        input.personaId,
        input.platform,
        input.postId,
      );
      // Re-importing a source must never reset the user's work.
      if (existing) return existing;
    }
    const folderId = this.checkedFolderId(input.personaId, input.folderId);
    const now = nowIso();
    const result = this.db
      .prepare(
        `INSERT INTO library_items
          (persona_id, kind, status, title, angle, body, notes, tags, target_platforms, platform, post_id, folder_id, cover_url, revision, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        input.personaId,
        input.kind,
        input.status,
        input.title,
        input.angle,
        input.body,
        input.notes,
        JSON.stringify(input.tags),
        JSON.stringify(input.targetPlatforms ?? []),
        input.platform ?? null,
        input.postId ?? null,
        folderId,
        input.coverUrl ?? "",
        0,
        now,
        now,
      );
    const id = Number(result.lastInsertRowid);
    this.snapshot(id, 0, "create");
    return this.get(id) as LibraryItem;
  }

  list(personaId: string, status?: string, kind?: string): LibraryItem[] {
    const params: string[] = [personaId];
    const where = ["persona_id = ?"];
    if (status) {
      where.push("status = ?");
      params.push(status);
    }
    if (kind) {
      where.push("kind = ?");
      params.push(kind);
    }
    return (
      this.db
        .prepare(
          `SELECT * FROM library_items WHERE ${where.join(" AND ")} ORDER BY updated_at DESC`,
        )
        .all(...params) as Row[]
    ).map(mapItem);
  }

  update(
    id: number,
    patch: {
      status?: LibraryStatus;
      title?: string;
      angle?: string;
      body?: string;
      notes?: string;
      tags?: string[];
      targetPlatforms?: PublishPlatform[];
      episodeId?: string | null;
      platform?: Platform | null;
      folderId?: number | null;
      coverUrl?: string;
    },
    options: { expectedRevision?: number; source?: string } = {},
  ): LibraryItem | null {
    const row = this.db
      .prepare("SELECT * FROM library_items WHERE id=?")
      .get(id) as Row | undefined;
    if (!row) return null;
    const current = mapItem(row);
    if (
      options.expectedRevision !== undefined &&
      options.expectedRevision !== current.revision
    ) {
      throw new LibraryRevisionConflictError(
        id,
        options.expectedRevision,
        current.revision,
      );
    }
    const folderId =
      patch.folderId === undefined
        ? undefined
        : this.checkedFolderId(current.personaId, patch.folderId);
    const nextRevision = current.revision + 1;
    const updated = this.db
      .prepare(
        `UPDATE library_items SET
           kind=CASE WHEN ? IN ('scripting','used') THEN 'topic' ELSE kind END,
           status=COALESCE(?,status), title=COALESCE(?,title), angle=COALESCE(?,angle),
           body=COALESCE(?,body), notes=COALESCE(?,notes), tags=COALESCE(?,tags),
           target_platforms=CASE WHEN ? THEN ? ELSE target_platforms END,
           episode_id=CASE WHEN ? THEN ? ELSE episode_id END,
           platform=CASE WHEN ? THEN ? ELSE platform END,
           folder_id=CASE WHEN ? THEN ? ELSE folder_id END,
           cover_url=CASE WHEN ? THEN ? ELSE cover_url END,
           revision=revision+1, updated_at=?
         WHERE id=? AND revision=?`,
      )
      .run(
        patch.status ?? null,
        patch.status ?? null,
        patch.title ?? null,
        patch.angle ?? null,
        patch.body ?? null,
        patch.notes ?? null,
        patch.tags ? JSON.stringify(patch.tags) : null,
        patch.targetPlatforms !== undefined ? 1 : 0,
        patch.targetPlatforms !== undefined
          ? JSON.stringify(patch.targetPlatforms)
          : null,
        patch.episodeId !== undefined ? 1 : 0,
        patch.episodeId ?? null,
        patch.platform !== undefined && row.post_id == null ? 1 : 0,
        patch.platform ?? null,
        folderId !== undefined ? 1 : 0,
        folderId ?? null,
        patch.coverUrl !== undefined ? 1 : 0,
        patch.coverUrl ?? null,
        nowIso(),
        id,
        current.revision,
      );
    if (Number(updated.changes) === 0) {
      const latest = this.get(id);
      throw new LibraryRevisionConflictError(
        id,
        current.revision,
        latest?.revision ?? current.revision + 1,
      );
    }
    this.snapshot(id, nextRevision, options.source ?? "user");
    this.pruneVersions(id);
    return this.get(id);
  }

  get(id: number): LibraryItem | null {
    const row = this.db
      .prepare("SELECT * FROM library_items WHERE id=?")
      .get(id) as Row | undefined;
    return row ? mapItem(row) : null;
  }

  delete(id: number): boolean {
    const info = this.db
      .prepare("DELETE FROM library_items WHERE id=?")
      .run(id);
    return Number(info.changes ?? 0) > 0;
  }

  clearEpisodeLink(episodeId: string): void {
    this.db
      .prepare("UPDATE library_items SET episode_id=NULL WHERE episode_id=?")
      .run(episodeId);
  }

  findBySource(
    personaId: string,
    platform: string,
    postId: string,
  ): LibraryItem | null {
    const row = this.db
      .prepare(
        "SELECT * FROM library_items WHERE persona_id=? AND platform=? AND post_id=?",
      )
      .get(personaId, platform, postId) as Row | undefined;
    return row ? mapItem(row) : null;
  }

  listVersions(itemId: number, limit = 50): LibraryVersion[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM library_item_versions WHERE item_id=? ORDER BY revision DESC LIMIT ?",
        )
        .all(itemId, Math.min(Math.max(limit, 1), 200)) as Row[]
    ).map(mapVersion);
  }

  version(itemId: number, versionId: number): LibraryVersion | null {
    const row = this.db
      .prepare(
        "SELECT * FROM library_item_versions WHERE item_id=? AND id=?",
      )
      .get(itemId, versionId) as Row | undefined;
    return row ? mapVersion(row) : null;
  }

  restore(itemId: number, versionId: number): LibraryItem | null {
    const version = this.version(itemId, versionId);
    if (!version) return null;
    return this.update(
      itemId,
      {
        title: version.title,
        angle: version.angle,
        body: version.body,
        notes: version.notes,
        status: version.status,
        tags: version.tags,
        folderId: version.folderId,
      },
      { source: "restore" },
    );
  }

  listFolders(personaId: string): LibraryFolder[] {
    return (
      this.db
        .prepare(
          `SELECT f.*, (SELECT COUNT(*) FROM library_items i WHERE i.folder_id=f.id AND i.status <> 'archived') AS item_count
           FROM library_folders f WHERE f.persona_id=? ORDER BY f.name`,
        )
        .all(personaId) as Row[]
    ).map(mapFolder);
  }

  getFolder(id: number): LibraryFolder | null {
    const row = this.db
      .prepare(
        `SELECT f.*, (SELECT COUNT(*) FROM library_items i WHERE i.folder_id=f.id AND i.status <> 'archived') AS item_count
         FROM library_folders f WHERE f.id=?`,
      )
      .get(id) as Row | undefined;
    return row ? mapFolder(row) : null;
  }

  findFolderByName(personaId: string, name: string): LibraryFolder | null {
    const row = this.db
      .prepare("SELECT * FROM library_folders WHERE persona_id=? AND name=?")
      .get(personaId, name.trim()) as Row | undefined;
    return row ? mapFolder(row) : null;
  }

  createFolder(personaId: string, name: string, color = ""): LibraryFolder {
    const now = nowIso();
    const result = this.db
      .prepare(
        "INSERT INTO library_folders (persona_id,name,color,created_at,updated_at) VALUES (?,?,?,?,?)",
      )
      .run(personaId, name.trim(), color, now, now);
    return this.getFolder(Number(result.lastInsertRowid)) as LibraryFolder;
  }

  updateFolder(
    id: number,
    patch: { name?: string; color?: string },
  ): LibraryFolder | null {
    this.db
      .prepare(
        "UPDATE library_folders SET name=COALESCE(?,name), color=COALESCE(?,color), updated_at=? WHERE id=?",
      )
      .run(patch.name ?? null, patch.color ?? null, nowIso(), id);
    return this.getFolder(id);
  }

  deleteFolder(id: number): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("UPDATE library_items SET folder_id=NULL WHERE folder_id=?").run(id);
      this.db.prepare("DELETE FROM library_folders WHERE id=?").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private checkedFolderId(
    personaId: string,
    folderId: number | null | undefined,
  ): number | null {
    if (folderId == null) return null;
    const folder = this.getFolder(folderId);
    if (!folder || folder.personaId !== personaId)
      throw new Error("文件夹不存在或不属于当前画像");
    return folderId;
  }

  private snapshot(itemId: number, revision: number, source: string): void {
    const row = this.db
      .prepare("SELECT * FROM library_items WHERE id=?")
      .get(itemId) as Row | undefined;
    if (!row) return;
    const item = mapItem(row);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO library_item_versions
          (item_id,revision,title,angle,body,notes,status,tags,folder_id,source,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        item.id,
        revision,
        item.title,
        item.angle,
        item.body,
        item.notes,
        item.status,
        JSON.stringify(item.tags),
        item.folderId,
        source,
        nowIso(),
      );
  }

  private pruneVersions(itemId: number): void {
    this.db
      .prepare(
        `DELETE FROM library_item_versions WHERE item_id=? AND id NOT IN (
           SELECT id FROM library_item_versions WHERE item_id=? ORDER BY revision DESC LIMIT 50
         )`,
      )
      .run(itemId, itemId);
  }
}
