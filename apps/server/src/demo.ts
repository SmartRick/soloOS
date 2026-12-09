import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ConversationRepository, PublishRepository, type DB } from "@maitian/db";

const TOPICS = [
  { id: "demo-creator", name: "AI 内容工作流", vertical: "AI 与创作", keywords: ["AI 工作流", "内容创作", "一个人团队"],
    authors: ["林间工作室", "一人创作实验", "阿树的工具箱", "周末摄影师"],
    titles: ["一个人的内容工作流", "从脚本到成片，只用一小时", "我的 Agent 记忆管理法", "10 个 Bot 组成的编辑部", "把微信群聊交给 AI 整理", "6 款剪辑工具的真实体验", "拍摄前先做这张清单", "不加班的素材管理方式", "用 AI 读完 50 份财报", "第一次做知识付费的复盘", "小团队的选题周会", "把灵感变成每周三条视频"] },
  { id: "demo-novel", name: "小说写作技巧", vertical: "网文写作", keywords: ["黄金三章", "开篇钩子", "人物塑造"],
    authors: ["阿南写作室", "小满故事集", "纸上练习生", "小说观察笔记"],
    titles: ["开篇先给读者一个问题", "黄金三章的三种写法", "人物为什么总像工具人", "把概述写成有画面的场景", "五个练习写出对白的潜台词", "悬念可以藏在一个动作里", "新手作者的素材整理方法", "长篇大纲从这六格开始", "让反派拥有自己的理由", "三分钟检查故事的节奏", "修改第一稿时先看这一点", "普通生活里也能找到冲突"] },
];

const xml = (value: string) => value.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]!);
function demoCover(title: string, index: number): string {
  const colors = ["#d9c8ff", "#b9e0ec", "#f3d98c", "#c4dcc8", "#efbfbb", "#d6d7ee"];
  const lines = title.match(/.{1,6}/g) ?? [title];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#f1eee6"/><path d="M0 120H600M0 280H600M0 440H600M0 600H600" stroke="#dedbd4"/><rect x="44" y="48" width="180" height="48" rx="8" fill="${colors[index % colors.length]}"/><text x="62" y="80" font-size="23" font-family="sans-serif" fill="#252525">麦田 · 演示 ${index + 1}</text>${lines.map((line, n) => `<text x="44" y="${230 + n * 100}" font-size="64" font-weight="700" font-family="Microsoft YaHei,PingFang SC,sans-serif" fill="#252525">${xml(line)}</text>`).join("")}<rect x="44" y="700" width="330" height="12" fill="${colors[index % colors.length]}"/><text x="44" y="754" font-size="20" font-family="sans-serif" fill="#777">创作记录 / SAMPLE CONTENT</text></svg>`;
}

export function seedDemo(db: DB, dataDir: string): void {
  const spendDay = new Date().toISOString().slice(0, 10); // same daily ledger as the DataX client
  if (db.prepare("SELECT value FROM meta WHERE key='demo-seed-v1'").get()) {
    db.prepare("UPDATE OR IGNORE datax_spend SET day=? WHERE day<>?").run(spendDay, spendDay);
    seedDemoConversations(db);
    seedDemoHistory(db);
    seedDemoAnalysis(db);
    seedDemoPublish(db, dataDir);
    return;
  }
  const archiveDir = path.join(dataDir, "archive", "demo");
  fs.mkdirSync(archiveDir, { recursive: true });
  const now = new Date().toISOString();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());
  const insert = (table: string, row: Record<string, string | number | null>) => {
    const keys = Object.keys(row);
    return Number(db.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...Object.values(row)).lastInsertRowid);
  };
  db.exec("BEGIN");
  try {
    for (const [personaIndex, topic] of TOPICS.entries()) {
      insert("personas", { id: topic.id, name: topic.name, vertical: topic.vertical,
        positioning: personaIndex ? "用具体案例，陪新人作者写好第一个故事。" : "记录一个人从选题、拍摄到多平台分发的工作方法。",
        audience: personaIndex ? "正在练习第一部长篇的新人作者" : "希望稳定更新的独立创作者",
        goal: "积累读者，验证内容方向", motivation: "把亲自做过的经验整理成可复用的方法", tone: "直接、具体、有案例",
        taboos: JSON.stringify(["未经核实的结论", "复制他人内容"]), formats: JSON.stringify(["口播", "图文卡片"]),
        target_followers_min: 5000, target_followers_max: 50000, cadence: "每周 3 条", status: "active", created_at: now, updated_at: now });
      for (const keyword of topic.keywords) insert("persona_keywords", { persona_id: topic.id, keyword, kind: "include", weight: 1 });
      for (const platform of ["xiaohongshu", "douyin"]) insert("own_accounts", { id: `${topic.id}-${platform}`, persona_id: topic.id, platform, display_name: `${topic.name} · 演示`, uid: `${topic.id}-${platform}`, enabled: 1, created_at: now });
      for (const [authorIndex, name] of topic.authors.entries()) {
        const platform = authorIndex % 2 ? "douyin" : "xiaohongshu";
        const authorId = `${topic.id}-author-${authorIndex}`;
        const followers = 7380 + authorIndex * 8127 + personaIndex * 1536;
        insert("post_authors", { platform, author_id: authorId, name, handle: `sample_${authorIndex}`, bio: "记录创作过程，分享实践经验。演示账号。", followers, following: 128, posts_count: 36 + authorIndex * 17, tier: "micro", url: "https://example.com", raw_json: "{}", last_synced_at: now });
        insert("benchmark_accounts", { persona_id: topic.id, platform, author_id: authorId, name, url: "https://example.com", followers, tier: "micro", tags: JSON.stringify(["演示", topic.vertical]), note: "用于观察标题、封面与内容结构的演示账号", last_profile_at: now, last_posts_at: now, created_at: now });
      }
      const folderBenchmark = insert("library_folders", { persona_id: topic.id, name: "对标素材", color: "", created_at: now, updated_at: now });
      const folderOriginal = insert("library_folders", { persona_id: topic.id, name: "原创选题", color: "", created_at: now, updated_at: now });
      for (const [index, title] of topic.titles.entries()) {
        const authorIndex = index % 4;
        const platform = authorIndex % 2 ? "douyin" : "xiaohongshu";
        const postId = `${topic.id}-post-${index}`;
        const file = path.join(archiveDir, `${postId}.svg`);
        fs.writeFileSync(file, demoCover(title, index));
        const bytes = fs.readFileSync(file);
        const mediaId = insert("media_assets", { platform, post_id: postId, kind: "image", source_url: "https://example.com/demo-cover", url_hash: postId, path: path.relative(dataDir, file), mime: "image/svg+xml", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), downloaded_at: now, metadata_json: '{"demo":true}' });
        const publishedAt = new Date(Date.now() - (index + 1) * 7_200_000).toISOString();
        insert("posts", { platform, post_id: postId, author_id: `${topic.id}-author-${authorIndex}`, author_name: topic.authors[authorIndex]!, title,
          text: `${title}。从一个真实问题出发，拆成准备、实践和复盘三个步骤。这是用于界面开发的演示内容。`, url: "https://example.com", type: index % 3 ? "video" : "image", published_at: publishedAt, duration: index % 3 ? 68 + index * 7 : null,
          cover_url: `/api/archive/media/${mediaId}/file`, hashtags: JSON.stringify(topic.keywords), raw_json: '{"demo":true}', first_seen_at: now, last_seen_at: now });
        const likes = 1273 + index * 817;
        insert("post_metrics", { platform, post_id: postId, collected_at: now, views: platform === "douyin" ? 18732 + index * 17412 : null, likes, comments: 72 + index * 28, favorites: 639 + index * 391, shares: 48 + index * 31 });
        insert("recommendations", { persona_id: topic.id, day, platform, post_id: postId, score: 94.7 - index * 2.3,
          reasons_json: JSON.stringify([{ code: "topic_match", label: `命中画像关键词「${topic.keywords[index % 3]}」`, weight: .4, evidence: { keywords: topic.keywords } }, { code: "high_engagement", label: `${likes.toLocaleString("zh-CN")} 次点赞，收藏 ${639 + index * 391} 次，适合观察内容结构`, weight: .3, evidence: { likes } }]), status: "new", created_at: now });
        if (index < 6) {
          const status = ["saved", "saved", "saved", "scripting", "scripting", "used"][index]!;
          insert("library_items", { persona_id: topic.id, kind: status === "saved" ? "inspiration" : "topic", status, title, angle: "用自己的实践和读者问题，重新组织一个具体案例。", body: index >= 3 ? `开头先用一个具体问题抓住读者，再把「${title}」拆成三个可执行步骤，最后用一个自己的失败案例收束。这里是可以继续编辑的演示稿件。` : "", notes: "保留结构参考，补上自己的素材与验证过程。演示条目。", tags: JSON.stringify(topic.keywords.slice(0, 2)), platform, post_id: postId, folder_id: index < 3 ? folderBenchmark : folderOriginal, cover_url: `/api/archive/media/${mediaId}/file`, revision: 0, created_at: now, updated_at: now });
        }
      }
    }
    for (let index = 0; index < 8; index++) {
      const capability = ["douyin.videos.search", "xiaohongshu.notes.search", "douyin.users.get", "xiaohongshu.users.notes.list"][index % 4]!;
      const file = path.join(archiveDir, `call-${index}.json`);
      const result = { demo: true, request_id: `demo-request-${index}`, data: { items: [{ title: TOPICS[0]!.titles[index] }] }, meta: { billing: { amount: .002 } } };
      fs.writeFileSync(file, JSON.stringify(result, null, 2));
      insert("datax_calls", { request_id: `demo-request-${index}`, capability, method: "GET", path: `/v1/${capability.replaceAll(".", "/")}`, params_json: JSON.stringify({ keyword: "内容创作", demo: true }), status: index === 7 ? "error" : "ok", http_status: index === 7 ? 429 : 200, amount_usd: index === 7 ? 0 : .002, response_json: JSON.stringify(result), response_path: path.relative(dataDir, file), source: "demo", started_at: now, finished_at: now, duration_ms: 238 + index * 129, error_json: index === 7 ? '{"message":"演示限流状态"}' : '{}' });
    }
    insert("datax_spend", { day: spendDay, capability: "douyin.videos.search", calls: 4, usd: .008 });
    insert("datax_spend", { day: spendDay, capability: "xiaohongshu.notes.search", calls: 3, usd: .006 });
    insert("meta", { key: "demo-seed-v1", value: now });
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  seedDemoConversations(db);
  seedDemoHistory(db);
  seedDemoAnalysis(db);
  seedDemoPublish(db, dataDir);
}

function demoDay(offset: number): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(
    new Date(Date.now() - offset * 86_400_000),
  );
}

function seedDemoHistory(db: DB): void {
  const authors = db.prepare(
    "SELECT platform, author_id, followers, posts_count FROM post_authors",
  ).all() as Array<{ platform: string; author_id: string; followers: number | null; posts_count: number | null }>;
  if (authors.length) {
    const hasAuthors = db.prepare("SELECT 1 FROM author_snapshots LIMIT 1").get();
    if (!hasAuthors) {
      const insert = db.prepare(
        "INSERT OR IGNORE INTO author_snapshots(day,platform,author_id,followers,posts_count,recorded_at) VALUES (?,?,?,?,?,?)",
      );
      for (const author of authors) {
        const base = author.followers ?? 1000;
        for (let offset = 13; offset >= 0; offset--) {
          const growth = 1 - offset * 0.006;
          insert.run(
            demoDay(offset),
            author.platform,
            author.author_id,
            Math.max(0, Math.round(base * growth)),
            Math.max(0, Math.round((author.posts_count ?? 20) - offset * 0.4)),
            new Date().toISOString(),
          );
        }
      }
    }
  }
  const posts = db.prepare(
    `SELECT p.platform, p.post_id,
       (SELECT views FROM post_metrics m WHERE m.platform=p.platform AND m.post_id=p.post_id ORDER BY collected_at DESC LIMIT 1) AS views,
       (SELECT likes FROM post_metrics m WHERE m.platform=p.platform AND m.post_id=p.post_id ORDER BY collected_at DESC LIMIT 1) AS likes,
       (SELECT comments FROM post_metrics m WHERE m.platform=p.platform AND m.post_id=p.post_id ORDER BY collected_at DESC LIMIT 1) AS comments,
       (SELECT favorites FROM post_metrics m WHERE m.platform=p.platform AND m.post_id=p.post_id ORDER BY collected_at DESC LIMIT 1) AS favorites,
       (SELECT shares FROM post_metrics m WHERE m.platform=p.platform AND m.post_id=p.post_id ORDER BY collected_at DESC LIMIT 1) AS shares
     FROM posts p`,
  ).all() as Array<{
    platform: string;
    post_id: string;
    views: number | null;
    likes: number | null;
    comments: number | null;
    favorites: number | null;
    shares: number | null;
  }>;
  if (!posts.length) return;
  const hasPosts = db.prepare("SELECT 1 FROM post_snapshots LIMIT 1").get();
  if (hasPosts) return;
  const insert = db.prepare(
    "INSERT OR IGNORE INTO post_snapshots(day,platform,post_id,views,likes,comments,favorites,shares) VALUES (?,?,?,?,?,?,?,?)",
  );
  for (const [index, post] of posts.entries()) {
    for (let offset = 13; offset >= 0; offset--) {
      const factor = 0.25 + (13 - offset) * 0.055 + (index % 4) * 0.01;
      insert.run(
        demoDay(offset),
        post.platform,
        post.post_id,
        post.views == null ? null : Math.round(post.views * Math.min(1, factor)),
        post.likes == null ? null : Math.round(post.likes * Math.min(1, factor)),
        post.comments == null ? null : Math.round(post.comments * Math.min(1, factor)),
        post.favorites == null ? null : Math.round(post.favorites * Math.min(1, factor)),
        post.shares == null ? null : Math.round(post.shares * Math.min(1, factor)),
      );
    }
  }
}

function seedDemoAnalysis(db: DB): void {
  const posts = db.prepare(
    "SELECT platform, post_id, title, text, duration FROM posts ORDER BY published_at DESC",
  ).all() as Array<{ platform: string; post_id: string; title: string; text: string; duration: number | null }>;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO content_analysis
      (platform, post_id, version, model, transcript, srt, features_json, analysis_json, confidence, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  );
  for (const post of posts) {
    if (
      db
        .prepare(
          "SELECT 1 FROM content_analysis WHERE platform=? AND post_id=? AND version='v1'",
        )
        .get(post.platform, post.post_id)
    )
      continue;
    const lines = (post.text || post.title).split(/[。！？]/).map((line) => line.trim()).filter(Boolean);
    const segments = lines.slice(0, 6).map((line, index) => ({
      start: index * 6 + 0.5,
      end: index * 6 + 5.5,
      text: line,
      speaker: null,
    }));
    if (!segments.length) continue;
    const transcript = segments.map((segment) => segment.text).join("\n");
    const srt = segments.map((segment, index) => {
      const format = (seconds: number) =>
        `00:00:${String(Math.floor(seconds)).padStart(2, "0")},000`;
      return `${index + 1}\n${format(segment.start)} --> ${format(segment.end)}\n${segment.text}\n`;
    }).join("\n");
    const features = {
      duration: post.duration ?? segments.at(-1)!.end,
      segmentCount: segments.length,
      wordCount: transcript.replace(/\s/g, "").length,
      hookType: /[?？]|为什么|怎么/.test(segments[0]!.text) ? "提问" : "陈述",
      titleLength: post.title.length,
      hasNumbers: /\d/.test(transcript),
      hasQuestion: /[?？]/.test(transcript),
      source: "demo",
    };
    const analysis = {
      hook: { type: features.hookType, firstLine: segments[0]!.text, why: "演示数据" },
      structure: segments.map((segment, index) => ({
        part: index === 0 ? "hook" : index === segments.length - 1 ? "cta" : "body",
        range: `${segment.start.toFixed(1)}-${segment.end.toFixed(1)}s`,
        summary: segment.text,
      })),
      transcriptSource: "demo",
      duration: features.duration,
      wordCount: features.wordCount,
      hasCta: false,
      lastLine: segments.at(-1)!.text,
      replicability: "演示占位",
      confidence: 0.5,
    };
    insert.run(post.platform, post.post_id, "v1", "demo-transcript", transcript, srt, JSON.stringify(features), JSON.stringify(analysis), 0.5, new Date().toISOString());
  }
}

function seedDemoConversations(db: DB) {
  if (db.prepare("SELECT value FROM meta WHERE key='demo-conversations-v1'").get()) return;
  const repo = new ConversationRepository(db);
  db.exec("BEGIN");
  try {
    for (const topic of TOPICS) {
      if (!db.prepare("SELECT id FROM personas WHERE id=?").get(topic.id)) continue;
      for (const [index, offset] of [0, 1, 9].entries()) {
        const date = new Date(Date.now() - offset * 86_400_000).toISOString();
        const conversation = repo.create(topic.id);
        repo.save(conversation.id, [
          { id: `${conversation.id}-user`, role: "user", content: [`${topic.keywords[0]}有哪些选题方向？`, "帮我分析最近收藏的内容", "接下来一周怎么安排创作？"][index]!, createdAt: date },
          { id: `${conversation.id}-assistant`, role: "assistant", content: `这是「${topic.name}」的演示历史对话。可以从「${topic.titles[index]}」切入，结合自己的素材整理一个具体案例，再补充读者最关心的问题。`, createdAt: date },
        ], 0);
        db.prepare("UPDATE conversations SET created_at=?,updated_at=? WHERE id=?").run(date, date, conversation.id);
      }
    }
    db.prepare("INSERT INTO meta(key,value) VALUES ('demo-conversations-v1',?)").run(new Date().toISOString());
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function demoWideCover(title: string, index: number): string {
  const colors = ["#d9c8ff", "#b9e0ec", "#f3d98c", "#c4dcc8", "#efbfbb", "#d6d7ee"];
  const lines = title.match(/.{1,9}/g) ?? [title];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#f5f2ea"/><rect x="44" y="42" width="188" height="42" rx="10" fill="${colors[index % colors.length]}"/><text x="62" y="70" font-size="21" font-family="sans-serif" fill="#1d1d1f">麦田 · 第 ${index + 1} 期</text>${lines.map((line, n) => `<text x="44" y="${210 + n * 86}" font-size="56" font-weight="700" font-family="Microsoft YaHei,PingFang SC,sans-serif" fill="#1d1d1f">${xml(line)}</text>`).join("")}<rect x="44" y="510" width="320" height="10" rx="5" fill="${colors[index % colors.length]}"/><text x="44" y="556" font-size="18" font-family="sans-serif" fill="#6e6e73">DEMO EPISODE / 演示样例</text></svg>`;
}

function seedDemoPublish(db: DB, dataDir: string): void {
  if (db.prepare("SELECT value FROM meta WHERE key='demo-publish-v1'").get()) return;
  const repo = new PublishRepository(db);
  if (repo.episodes().length > 0) {
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('demo-publish-v1',?)").run(new Date().toISOString());
    return;
  }
  const publishRoot = path.join(dataDir, "publish-demo");
  fs.mkdirSync(publishRoot, { recursive: true });
  const platforms = [
    "bilibili",
    "douyin",
    "xhs",
    "channels",
    "youtube",
    "x",
    "instagram",
    "threads",
  ];
  const nowIso = new Date().toISOString();
  const todaySlash = (() => {
    const d = new Date(Date.now() + 8 * 3600e3);
    return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  })();

  repo.setSetting("publish.config", {
    name: "麦田 · 演示",
    driver: "direct",
    plugin: "store",
    chromePort: 9333,
    chromeProfile: "~/publish-hub/chrome-profile",
    rootPath: publishRoot,
    web: { host: "127.0.0.1", port: 8790, key: "", widgetToken: "demo-widget-token" },
  });

  const defs = [
    { id: "demo-ep-1", ep: 1, nick: "一人工作流", title: "一人工作流｜用 AI 搭完每周三条视频的流水线", offsetDays: 12, status: "published", baseViews: 24800, dur: 412, campaign: "workflow-01" },
    { id: "demo-ep-2", ep: 2, nick: "记忆管理法", title: "记忆管理法｜让 Agent 越用越懂你的三层目录", offsetDays: 9, status: "published", baseViews: 31600, dur: 538, campaign: "memory-02" },
    { id: "demo-ep-3", ep: 3, nick: "选题周会", title: "选题周会｜15 分钟从对标账号里筛出高潜话题", offsetDays: 6, status: "published", baseViews: 19400, dur: 365, campaign: "topic-03" },
    { id: "demo-ep-4", ep: 4, nick: "多平台分发", title: "多平台分发｜一套素材一次填完 8 个平台", offsetDays: 2, status: "published", baseViews: 42100, dur: 486, campaign: "publish-04" },
    { id: "demo-ep-5", ep: 5, nick: "脚本拆解", title: "脚本拆解｜高完播开头为什么都只讲一件事", offsetDays: -1, status: "waiting", baseViews: 0, dur: 390, campaign: "hook-05" },
    { id: "demo-ep-6", ep: 6, nick: "复盘模板", title: "复盘模板｜发完 72 小时只盯这四个指标", offsetDays: -3, status: "planned", baseViews: 0, dur: 440, campaign: "review-06" },
  ];
  const weights: Record<string, number> = {
    bilibili: 0.24,
    douyin: 0.30,
    xhs: 0.16,
    channels: 0.10,
    youtube: 0.08,
    x: 0.06,
    instagram: 0.04,
    threads: 0.02,
  };

  const usedLib = db
    .prepare("SELECT id FROM library_items WHERE persona_id='demo-creator' AND status='used' LIMIT 1")
    .get() as { id?: number } | undefined;

  db.exec("BEGIN");
  try {
    for (const [idx, def] of defs.entries()) {
      const epDir = path.join(publishRoot, def.id);
      fs.mkdirSync(epDir, { recursive: true });
      fs.writeFileSync(path.join(epDir, "cover-3x4.svg"), demoCover(def.nick, idx));
      fs.writeFileSync(path.join(epDir, "cover-4x3.svg"), demoWideCover(def.nick, idx));
      const schedDate = new Date(Date.now() - def.offsetDays * 86_400_000);
      const schedIso = new Date(schedDate.getTime() + 8 * 3600e3)
        .toISOString()
        .slice(0, 16)
        .replace("T", " ");
      const createdAt = new Date(schedDate.getTime() - 6 * 3600e3).toISOString();

      const platformCopy: Record<string, unknown> = {};
      for (const p of platforms) {
        const utm = ["bilibili", "youtube", "x"].includes(p)
          ? `\n\n完整资料：https://example.com/kit?utm_source=${p}&utm_medium=video&utm_campaign=${def.campaign}`
          : "";
        platformCopy[p] = {
          title: def.title,
          shortTitle: def.nick,
          desc: `围绕「${def.nick}」拆解真实操作步骤与避坑清单（演示文案）。${utm}`,
          tags: ["AI工作流", "自媒体", def.nick],
          covers: p === "youtube" ? ["4x3"] : ["3x4", "4x3"],
          published_at: def.status === "published" ? schedIso : "",
          published_title: def.title,
          url: def.status === "published" ? `https://example.com/${p}/${def.id}?utm_campaign=${def.campaign}` : "",
        };
      }
      const project = {
        id: def.id,
        episode: def.ep,
        series: "AI 内容工作流",
        nick: def.nick,
        name: def.title,
        schedule: `${schedIso.replace(" ", "T")}:00+08:00`,
        durationSec: def.dur,
        covers: { "3x4": "cover-3x4.svg", "4x3": "cover-4x3.svg" },
        platforms: platformCopy,
      };
      fs.writeFileSync(path.join(epDir, "publish.json"), JSON.stringify(project, null, 2));
      fs.writeFileSync(path.join(epDir, "发布素材.md"), `# ${def.title}\n\n> 序号：${def.ep}\n> 定时发布：${schedIso}\n\n演示发布素材。\n`);

      const linkedLibId = def.id === "demo-ep-4" && usedLib?.id ? usedLib.id : null;
      repo.upsertEpisode({
        id: def.id,
        episode: def.ep,
        name: def.title,
        dir: epDir,
        schedule: project.schedule,
        libraryItemId: linkedLibId,
        createdAt,
      });
      if (linkedLibId) {
        db.prepare("UPDATE library_items SET episode_id=? WHERE id=?").run(def.id, linkedLibId);
      }
      repo.saveSnapshot(def.id, project);

      for (const p of platforms) {
        if (def.status === "published") {
          repo.setTask(def.id, p, "published", "已发布", {
            url: `https://example.com/${p}/${def.id}`,
            publishedAt: schedDate.toISOString(),
            publishedTitle: def.title,
          });
          const totalViews = Math.round(def.baseViews * (weights[p] ?? 0.05));
          const maxAge = Math.min(def.offsetDays, 7);
          for (let age = 0; age <= maxAge; age++) {
            const ratio = age === 0 ? 0.28 : Math.min(1, 0.28 + (age / Math.max(1, maxAge)) * 0.72);
            const views = Math.round(totalViews * ratio);
            const likes = Math.round(views * 0.048);
            const comments = Math.round(views * 0.006);
            const favorites = Math.round(views * 0.022);
            const shares = Math.round(views * 0.008);
            repo.saveMetric(demoDay(def.offsetDays - age), def.id, p, {
              views,
              likes,
              comments,
              favorites,
              shares,
            });
          }
          for (const h of [2, 12, 24, 48, 72]) {
            const ts = schedDate.getTime() + h * 3600e3;
            if (ts > Date.now()) continue;
            const ratio = Math.min(1, 0.14 + (h / 72) * 0.78);
            const views = Math.round(totalViews * ratio);
            db.prepare(
              "INSERT OR IGNORE INTO publish_samples(ts,episode_id,platform,views,likes,comments,favorites,shares) VALUES (?,?,?,?,?,?,?,?)",
            ).run(
              new Date(ts).toISOString().slice(0, 16),
              def.id,
              p,
              views,
              Math.round(views * 0.045),
              Math.round(views * 0.005),
              Math.round(views * 0.02),
              Math.round(views * 0.007),
            );
          }
        } else if (def.status === "waiting") {
          const isDomestic = ["bilibili", "douyin", "xhs", "channels"].includes(p);
          repo.setTask(
            def.id,
            p,
            isDomestic ? "awaiting_user" : "scheduled",
            isDomestic ? "已设定时，核对后点「定时发布」" : "已自动定时",
          );
        } else {
          repo.setTask(def.id, p, "planned", "计划中");
        }
      }
      repo.log(def.id, "", def.status === "published" ? "links" : "plan", def.status === "published" ? "已同步 8 个平台链接" : "已登记排期");
    }

    const baseFans: Record<string, number> = {
      bilibili: 18400,
      douyin: 26900,
      xhs: 14200,
      channels: 8600,
      youtube: 6300,
      x: 9100,
      instagram: 3800,
      threads: 2400,
    };
    const insertFollower = db.prepare(
      "INSERT OR IGNORE INTO publish_followers(day,platform,total,gain,loss,source,collected_at) VALUES (?,?,?,?,?,?,?)",
    );
    for (const p of platforms) {
      const start = baseFans[p] ?? 2000;
      let cur = start;
      for (let offset = 13; offset >= 0; offset--) {
        const gain = Math.round((start * 0.0028) + ((13 - offset) % 3) * 14);
        const loss = Math.round(gain * 0.18);
        cur += gain - loss;
        insertFollower.run(demoDay(offset), p, cur, gain, loss, "demo", nowIso);
      }
      repo.setMeta(`login:${p}`, p === "channels" ? "out" : "ok");
      repo.setMeta(`loginReason:${p}`, p === "channels" ? "演示：需重新扫码" : "");
      repo.setMeta(`loginDay:${p}`, todaySlash);
    }

    repo.setMeta("doctorDay", todaySlash);
    repo.setMeta("metricsDay", todaySlash);
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('demo-publish-v1',?)").run(nowIso);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
