import path from "node:path";
import { openDatabase, PublishRepository } from "@maitian/db";
import {
  PublishConfigService,
  migrateLegacyPublishData,
} from "@maitian/publish";
import { loadConfig, REPO_ROOT } from "./config.js";

const apply = process.argv.includes("--apply");
const sourceArg = process.argv.find((arg) => arg.startsWith("--source="));
const config = loadConfig();
const db = openDatabase(config.dbPath);
try {
  const repo = new PublishRepository(db);
  const publishConfig = new PublishConfigService(repo, {
    repoRoot: REPO_ROOT,
  });
  const sourcePath = sourceArg
    ? path.resolve(sourceArg.slice("--source=".length))
    : publishConfig.legacyDbPath();
  const report = migrateLegacyPublishData({
    sourcePath,
    target: repo,
    config: publishConfig,
    dryRun: !apply,
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.sourceExists) {
    console.log(
      `\n旧版数据库不存在：${sourcePath}\n当前机器没有可迁移的发布历史；新发布工程会直接写入 ${config.dbPath}。`,
    );
  } else if (!apply) {
    console.log("\n这是 dry-run；确认后运行 pnpm migrate:publish --apply 写入新库。");
  } else {
    console.log("\n迁移完成。旧库未修改，已记录 publish_meta.legacyDbImportedAt。");
  }
} finally {
  db.close();
}
