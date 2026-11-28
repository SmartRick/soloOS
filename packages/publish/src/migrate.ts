import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { PublishRepository } from "@maitian/db";
import { nowIso } from "@maitian/db";
import type { PublishConfigService } from "./config.js";

interface TableSpec {
  source: string;
  target: string;
  columns: string[];
  defaults?: Record<string, unknown>;
  episodeColumn?: string;
}

const TABLES: TableSpec[] = [
  {
    source: "episodes",
    target: "publish_episodes",
    columns: ["id", "episode", "name", "dir", "schedule", "created_at"],
    defaults: { name: "", dir: "", created_at: nowIso() },
  },
  {
    source: "tasks",
    target: "publish_tasks",
    columns: [
      "episode_id",
      "platform",
      "state",
      "detail",
      "url",
      "tab_id",
      "updated_at",
      "published_at",
      "published_title",
    ],
    defaults: { state: "pending", detail: "", updated_at: nowIso() },
    episodeColumn: "episode_id",
  },
  {
    source: "metrics",
    target: "publish_metrics",
    columns: [
      "day",
      "episode_id",
      "platform",
      "views",
      "likes",
      "comments",
      "favorites",
      "shares",
      "extra",
      "collected_at",
    ],
    defaults: { extra: "{}", collected_at: nowIso() },
    episodeColumn: "episode_id",
  },
  {
    source: "samples",
    target: "publish_samples",
    columns: [
      "ts",
      "episode_id",
      "platform",
      "views",
      "likes",
      "comments",
      "favorites",
      "shares",
    ],
    episodeColumn: "episode_id",
  },
  {
    source: "snapshots",
    target: "publish_snapshots",
    columns: ["episode_id", "taken_at", "project"],
    defaults: { taken_at: nowIso(), project: "{}" },
    episodeColumn: "episode_id",
  },
  {
    source: "followers",
    target: "publish_followers",
    columns: [
      "day",
      "platform",
      "total",
      "gain",
      "loss",
      "source",
      "collected_at",
    ],
    defaults: { source: "", collected_at: nowIso() },
  },
  {
    source: "site_daily",
    target: "publish_site_daily",
    columns: [
      "day",
      "reg",
      "vip",
      "orders",
      "revenue",
      "refund",
      "paid_users",
      "visitors",
    ],
  },
  {
    source: "site_orders",
    target: "publish_site_orders",
    columns: ["id", "title", "amount", "status", "time", "kind"],
    defaults: { title: "", status: "" },
  },
  {
    source: "site_campaigns",
    target: "publish_site_campaigns",
    columns: [
      "campaign",
      "sources",
      "reg",
      "vip",
      "orders",
      "revenue",
      "updated_at",
    ],
    defaults: { sources: "", updated_at: nowIso() },
  },
  {
    source: "site_channels",
    target: "publish_site_channels",
    columns: ["source", "label", "reg", "vip", "orders", "revenue", "updated_at"],
    defaults: { label: "", updated_at: nowIso() },
  },
  {
    source: "board_records",
    target: "publish_board_records",
    columns: ["tbl", "key", "record_id"],
  },
  {
    source: "logs",
    target: "publish_logs",
    columns: ["id", "ts", "episode_id", "platform", "action", "result"],
    defaults: {
      ts: nowIso(),
      episode_id: "",
      platform: "",
      action: "",
      result: "",
    },
  },
  {
    source: "meta",
    target: "publish_meta",
    columns: ["key", "value"],
  },
  {
    source: "account_videos",
    target: "publish_account_videos",
    columns: [
      "platform",
      "id",
      "title",
      "url",
      "published_at",
      "views",
      "likes",
      "comments",
      "favorites",
      "shares",
      "extra",
      "collected_at",
      "active",
    ],
    defaults: {
      title: "",
      url: "",
      extra: "{}",
      collected_at: nowIso(),
      active: 1,
    },
  },
  {
    source: "account_traffic_daily",
    target: "publish_account_traffic_daily",
    columns: ["day", "platform", "views", "videos", "collected_at"],
    defaults: { collected_at: nowIso() },
  },
  {
    source: "account_traffic_state",
    target: "publish_account_traffic_state",
    columns: ["platform", "synced_at", "count", "error"],
    defaults: { error: "" },
  },
  {
    source: "account_traffic_identity",
    target: "publish_account_traffic_identity",
    columns: ["platform", "uid"],
    defaults: { uid: "" },
  },
  {
    source: "account_traffic_lock",
    target: "publish_account_traffic_lock",
    columns: ["id", "owner", "until"],
    defaults: { owner: "", until: 0 },
  },
];

export interface PublishMigrationTableReport {
  source: number;
  copied: number;
  skipped: boolean;
}

export interface PublishMigrationReport {
  sourcePath: string;
  sourceExists: boolean;
  applied: boolean;
  tables: Record<string, PublishMigrationTableReport>;
  importedConfig: boolean;
  errors: string[];
}

function tableExists(db: DatabaseSync, table: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(table),
  );
}

function sqlValue(value: unknown): string | number | bigint | null | Uint8Array {
  if (value == null) return null;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  )
    return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  return String(value);
}

function columnsOf(db: DatabaseSync, table: string): Set<string> {
  return new Set(
    (
      db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string;
      }>
    ).map((row) => row.name),
  );
}

function copyTable(
  source: DatabaseSync,
  target: DatabaseSync,
  spec: TableSpec,
  episodeIds: Set<string> | null,
): PublishMigrationTableReport {
  if (!tableExists(source, spec.source)) {
    return { source: 0, copied: 0, skipped: true };
  }
  const sourceColumns = columnsOf(source, spec.source);
  const available = spec.columns.filter((column) =>
    sourceColumns.has(column),
  );
  if (!available.length)
    return { source: 0, copied: 0, skipped: true };
  const rows = source
    .prepare(`SELECT ${available.join(", ")} FROM ${spec.source}`)
    .all() as Array<Record<string, unknown>>;
  const filtered =
    spec.episodeColumn && episodeIds
      ? rows.filter((row) =>
          episodeIds.has(String(row[spec.episodeColumn!] ?? "")),
        )
      : rows;
  if (!filtered.length)
    return { source: rows.length, copied: 0, skipped: false };

  const statement = target.prepare(
    `INSERT OR REPLACE INTO ${spec.target} (${available.join(", ")})
     VALUES (${available.map(() => "?").join(", ")})`,
  );
  let copied = 0;
  for (const row of filtered) {
    const values = available.map((column) =>
      sqlValue(row[column] ?? spec.defaults?.[column] ?? null),
    );
    try {
      statement.run(...values);
      copied++;
    } catch {
      // A row that no longer satisfies the new schema is skipped, not fatal.
      // The report exposes the difference between source and copied.
    }
  }
  return { source: rows.length, copied, skipped: false };
}

export function migrateLegacyPublishData(options: {
  sourcePath: string;
  target: PublishRepository;
  config?: PublishConfigService;
  dryRun?: boolean;
}): PublishMigrationReport {
  const report: PublishMigrationReport = {
    sourcePath: options.sourcePath,
    sourceExists: fs.existsSync(options.sourcePath),
    applied: false,
    tables: {},
    importedConfig: false,
    errors: [],
  };
  if (!report.sourceExists) return report;

  const source = new DatabaseSync(options.sourcePath, { readOnly: true });
  const target = options.target.database;
  try {
    const episodeRows = tableExists(source, "episodes")
      ? (source.prepare("SELECT id FROM episodes").all() as Array<{
          id: string;
        }>)
      : [];
    const episodeIds = new Set(episodeRows.map((row) => String(row.id)));

    if (options.dryRun) {
      for (const spec of TABLES) {
        if (!tableExists(source, spec.source)) {
          report.tables[spec.source] = {
            source: 0,
            copied: 0,
            skipped: true,
          };
          continue;
        }
        const count = source
          .prepare(`SELECT COUNT(*) AS n FROM ${spec.source}`)
          .get() as { n: number };
        report.tables[spec.source] = {
          source: Number(count.n),
          copied: 0,
          skipped: false,
        };
      }
      return report;
    }

    target.exec("BEGIN");
    try {
      for (const spec of TABLES) {
        report.tables[spec.source] = copyTable(
          source,
          target,
          spec,
          episodeIds,
        );
      }
      target
        .prepare(
          "INSERT OR REPLACE INTO publish_meta (key, value) VALUES (?,?)",
        )
        .run("legacyDbImportedAt", nowIso());
      target
        .prepare(
          "INSERT OR REPLACE INTO publish_meta (key, value) VALUES (?,?)",
        )
        .run("legacyDbPath", options.sourcePath);
      target.exec("COMMIT");
      report.applied = true;
    } catch (error) {
      target.exec("ROLLBACK");
      report.errors.push(
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }

    if (options.config) {
      report.importedConfig = Boolean(options.config.importLegacy());
    }
    return report;
  } finally {
    source.close();
  }
}
