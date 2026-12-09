export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial-intelligence-schema",
    sql: `
CREATE TABLE IF NOT EXISTS personas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  vertical TEXT NOT NULL DEFAULT '',
  positioning TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT '',
  goal TEXT NOT NULL DEFAULT '',
  motivation TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  taboos TEXT NOT NULL DEFAULT '[]',
  formats TEXT NOT NULL DEFAULT '[]',
  target_followers_min INTEGER,
  target_followers_max INTEGER,
  cadence TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS persona_keywords (
  persona_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'include',
  weight REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (persona_id, keyword, kind),
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS persona_keywords_persona ON persona_keywords(persona_id);

CREATE TABLE IF NOT EXISTS own_accounts (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  uid TEXT NOT NULL DEFAULT '',
  chrome_port INTEGER,
  chrome_profile TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS own_accounts_persona ON own_accounts(persona_id);
CREATE UNIQUE INDEX IF NOT EXISTS own_accounts_uid ON own_accounts(platform, uid) WHERE uid <> '';

CREATE TABLE IF NOT EXISTS benchmark_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  author_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  followers INTEGER,
  tier TEXT NOT NULL DEFAULT 'unknown',
  tags TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  last_profile_at TEXT,
  last_posts_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (persona_id, platform, author_id),
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS benchmark_persona ON benchmark_accounts(persona_id);

CREATE TABLE IF NOT EXISTS post_authors (
  platform TEXT NOT NULL,
  author_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  handle TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  followers INTEGER,
  following INTEGER,
  posts_count INTEGER,
  tier TEXT NOT NULL DEFAULT 'unknown',
  url TEXT NOT NULL DEFAULT '',
  raw_json TEXT NOT NULL DEFAULT '{}',
  last_synced_at TEXT,
  PRIMARY KEY (platform, author_id)
);

CREATE TABLE IF NOT EXISTS posts (
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  owner_type TEXT NOT NULL DEFAULT 'benchmark',
  author_id TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'video',
  published_at TEXT,
  duration REAL,
  cover_url TEXT NOT NULL DEFAULT '',
  hashtags TEXT NOT NULL DEFAULT '[]',
  raw_json TEXT NOT NULL DEFAULT '{}',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (platform, post_id)
);
CREATE INDEX IF NOT EXISTS posts_author ON posts(platform, author_id);
CREATE INDEX IF NOT EXISTS posts_published ON posts(published_at DESC);

CREATE TABLE IF NOT EXISTS post_metrics (
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  extra TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (platform, post_id, collected_at)
);
CREATE INDEX IF NOT EXISTS post_metrics_post ON post_metrics(platform, post_id, collected_at DESC);

CREATE TABLE IF NOT EXISTS post_snapshots (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  PRIMARY KEY (day, platform, post_id)
);

CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  score REAL NOT NULL,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL,
  UNIQUE (persona_id, day, platform, post_id),
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS recommendations_persona_day ON recommendations(persona_id, day DESC);

CREATE TABLE IF NOT EXISTS content_analysis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  version TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  srt TEXT NOT NULL DEFAULT '',
  features_json TEXT NOT NULL DEFAULT '{}',
  analysis_json TEXT NOT NULL DEFAULT '{}',
  confidence REAL,
  created_at TEXT NOT NULL,
  UNIQUE (platform, post_id, version)
);

CREATE TABLE IF NOT EXISTS library_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'inspiration',
  status TEXT NOT NULL DEFAULT 'saved',
  title TEXT NOT NULL DEFAULT '',
  angle TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  platform TEXT,
  post_id TEXT,
  episode_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS library_persona_status ON library_items(persona_id, status, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS library_unique_source ON library_items(persona_id, platform, post_id) WHERE post_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  statement TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  confidence REAL,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS insights_persona ON insights(persona_id, created_at DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS insights_fts USING fts5(
  statement,
  content='insights',
  content_rowid='id'
);
CREATE TRIGGER IF NOT EXISTS insights_ai AFTER INSERT ON insights BEGIN
  INSERT INTO insights_fts(rowid, statement) VALUES (new.id, new.statement);
END;
CREATE TRIGGER IF NOT EXISTS insights_ad AFTER DELETE ON insights BEGIN
  INSERT INTO insights_fts(insights_fts, rowid, statement) VALUES ('delete', old.id, old.statement);
END;
CREATE TRIGGER IF NOT EXISTS insights_au AFTER UPDATE ON insights BEGIN
  INSERT INTO insights_fts(insights_fts, rowid, statement) VALUES ('delete', old.id, old.statement);
  INSERT INTO insights_fts(rowid, statement) VALUES (new.id, new.statement);
END;

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  persona_id TEXT,
  goal TEXT NOT NULL DEFAULT '',
  messages_json TEXT NOT NULL DEFAULT '[]',
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  result TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'running',
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_runs_persona ON agent_runs(persona_id, created_at DESC);

CREATE TABLE IF NOT EXISTS datax_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL DEFAULT '',
  capability TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'running',
  code TEXT NOT NULL DEFAULT '',
  http_status INTEGER,
  amount_usd REAL NOT NULL DEFAULT 0,
  balance_after REAL,
  response_json TEXT NOT NULL DEFAULT '{}',
  response_path TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  end_user TEXT NOT NULL DEFAULT '',
  error_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS datax_calls_capability ON datax_calls(capability, started_at DESC);
CREATE INDEX IF NOT EXISTS datax_calls_request ON datax_calls(request_id);

CREATE TABLE IF NOT EXISTS datax_cache (
  capability TEXT NOT NULL,
  params_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (capability, params_hash)
);

CREATE TABLE IF NOT EXISTS datax_spend (
  day TEXT NOT NULL,
  capability TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, capability)
);

CREATE TABLE IF NOT EXISTS media_assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'video',
  source_url TEXT NOT NULL,
  url_hash TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  downloaded_at TEXT NOT NULL,
  expires_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (platform, post_id, url_hash)
);
CREATE INDEX IF NOT EXISTS media_assets_post ON media_assets(platform, post_id);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  run_after TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, run_after);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  { version: 2, name: "agent-conversations", sql: `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '新对话',
  messages_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY(persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS conversations_persona_updated ON conversations(persona_id, updated_at DESC);
` },
  { version: 3, name: "library-drafts-folders", sql: `
ALTER TABLE library_items ADD COLUMN body TEXT NOT NULL DEFAULT '';
ALTER TABLE library_items ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_items ADD COLUMN folder_id INTEGER;
ALTER TABLE library_items ADD COLUMN cover_url TEXT NOT NULL DEFAULT '';
UPDATE library_items SET status = 'saved' WHERE status = 'inbox';
UPDATE library_items SET status = 'scripting' WHERE status = 'selected';
UPDATE library_items SET cover_url = COALESCE((
  SELECT p.cover_url FROM posts p
  WHERE p.platform = library_items.platform AND p.post_id = library_items.post_id
), '') WHERE cover_url = '' AND post_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS library_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE,
  UNIQUE (persona_id, name)
);
CREATE INDEX IF NOT EXISTS library_folders_persona ON library_folders(persona_id, name);

CREATE TABLE IF NOT EXISTS library_item_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  angle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'saved',
  tags TEXT NOT NULL DEFAULT '[]',
  folder_id INTEGER,
  source TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  FOREIGN KEY (item_id) REFERENCES library_items(id) ON DELETE CASCADE,
  UNIQUE (item_id, revision)
);
CREATE INDEX IF NOT EXISTS library_versions_item ON library_item_versions(item_id, revision DESC);
` },
  { version: 4, name: "repair-library-source-metadata", sql: `
UPDATE library_items SET status = 'saved' WHERE status = 'inbox';
UPDATE library_items SET status = 'scripting' WHERE status = 'selected';
UPDATE library_items SET cover_url = COALESCE((
  SELECT p.cover_url FROM posts p
  WHERE p.platform = library_items.platform AND p.post_id = library_items.post_id
), '') WHERE cover_url = '' AND post_id IS NOT NULL;
` },
  { version: 5, name: "job-execution-state", sql: `
ALTER TABLE jobs ADD COLUMN persona_id TEXT;
ALTER TABLE jobs ADD COLUMN result_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE jobs ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN finished_at TEXT;
CREATE INDEX IF NOT EXISTS jobs_persona_status ON jobs(persona_id, status, created_at DESC);
` },
  { version: 6, name: "local-assets-and-author-snapshots", sql: `
ALTER TABLE post_authors ADD COLUMN avatar_url TEXT NOT NULL DEFAULT '';
ALTER TABLE own_accounts ADD COLUMN avatar_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS author_snapshots (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  author_id TEXT NOT NULL,
  followers INTEGER,
  posts_count INTEGER,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (day, platform, author_id)
);
CREATE INDEX IF NOT EXISTS author_snapshots_author ON author_snapshots(platform, author_id, day DESC);

CREATE TABLE IF NOT EXISTS chat_attachments (
  id TEXT PRIMARY KEY,
  persona_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_attachments_conversation ON chat_attachments(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS chat_attachments_persona ON chat_attachments(persona_id, created_at DESC);
` },
  { version: 7, name: "persona-schedules-and-reviews", sql: `
CREATE TABLE IF NOT EXISTS persona_schedules (
  persona_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  intel_time TEXT NOT NULL DEFAULT '08:30',
  review_time TEXT NOT NULL DEFAULT '21:00',
  timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  platforms TEXT NOT NULL DEFAULT '["douyin","xiaohongshu"]',
  last_intel_day TEXT,
  last_review_day TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS review_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'daily',
  summary TEXT NOT NULL DEFAULT '',
  metrics_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE (persona_id, day, kind),
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS review_snapshots_persona ON review_snapshots(persona_id, day DESC);
` },
  { version: 8, name: "library-proposals", sql: `
CREATE TABLE IF NOT EXISTS library_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  base_revision INTEGER NOT NULL,
  patch_json TEXT NOT NULL DEFAULT '{}',
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  applied_at TEXT,
  FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES library_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS library_proposals_item ON library_proposals(item_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS library_proposals_persona ON library_proposals(persona_id, status, created_at DESC);
` },
  {
    version: 9,
    name: "publishing-domain",
    sql: `
CREATE TABLE IF NOT EXISTS publish_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_episodes (
  id TEXT PRIMARY KEY,
  episode INTEGER,
  name TEXT NOT NULL DEFAULT '',
  dir TEXT NOT NULL DEFAULT '',
  schedule TEXT,
  created_at TEXT NOT NULL,
  library_item_id INTEGER,
  FOREIGN KEY (library_item_id) REFERENCES library_items(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS publish_episodes_created ON publish_episodes(created_at DESC);
CREATE INDEX IF NOT EXISTS publish_episodes_library ON publish_episodes(library_item_id);

CREATE TABLE IF NOT EXISTS publish_tasks (
  episode_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  detail TEXT NOT NULL DEFAULT '',
  url TEXT,
  tab_id INTEGER,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  published_title TEXT,
  PRIMARY KEY (episode_id, platform),
  FOREIGN KEY (episode_id) REFERENCES publish_episodes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS publish_tasks_state ON publish_tasks(state, updated_at DESC);

CREATE TABLE IF NOT EXISTS publish_metrics (
  day TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  extra TEXT NOT NULL DEFAULT '{}',
  collected_at TEXT NOT NULL,
  PRIMARY KEY (day, episode_id, platform),
  FOREIGN KEY (episode_id) REFERENCES publish_episodes(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS publish_metrics_episode ON publish_metrics(episode_id, day DESC);

CREATE TABLE IF NOT EXISTS publish_samples (
  ts TEXT NOT NULL,
  episode_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  PRIMARY KEY (ts, episode_id, platform),
  FOREIGN KEY (episode_id) REFERENCES publish_episodes(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS publish_snapshots (
  episode_id TEXT PRIMARY KEY,
  taken_at TEXT NOT NULL,
  project TEXT NOT NULL,
  FOREIGN KEY (episode_id) REFERENCES publish_episodes(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS publish_followers (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  total INTEGER,
  gain INTEGER,
  loss INTEGER,
  source TEXT NOT NULL DEFAULT '',
  collected_at TEXT NOT NULL,
  PRIMARY KEY (day, platform)
);

CREATE TABLE IF NOT EXISTS publish_site_daily (
  day TEXT PRIMARY KEY,
  reg INTEGER,
  vip INTEGER,
  orders INTEGER,
  revenue REAL,
  refund REAL,
  paid_users INTEGER,
  visitors INTEGER
);

CREATE TABLE IF NOT EXISTS publish_site_orders (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  amount REAL,
  status TEXT NOT NULL DEFAULT '',
  time TEXT,
  kind TEXT
);
CREATE INDEX IF NOT EXISTS publish_site_orders_time ON publish_site_orders(time DESC, id DESC);

CREATE TABLE IF NOT EXISTS publish_site_campaigns (
  campaign TEXT PRIMARY KEY,
  sources TEXT NOT NULL DEFAULT '',
  reg INTEGER,
  vip INTEGER,
  orders INTEGER,
  revenue REAL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_site_channels (
  source TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  reg INTEGER,
  vip INTEGER,
  orders INTEGER,
  revenue REAL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_board_records (
  tbl TEXT NOT NULL,
  key TEXT NOT NULL,
  record_id TEXT NOT NULL,
  PRIMARY KEY (tbl, key)
);

CREATE TABLE IF NOT EXISTS publish_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  episode_id TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS publish_logs_episode ON publish_logs(episode_id, id DESC);

CREATE TABLE IF NOT EXISTS publish_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_account_videos (
  platform TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  extra TEXT NOT NULL DEFAULT '{}',
  collected_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (platform, id)
);

CREATE TABLE IF NOT EXISTS publish_account_traffic_daily (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  views INTEGER,
  videos INTEGER,
  collected_at TEXT NOT NULL,
  PRIMARY KEY (day, platform)
);

CREATE TABLE IF NOT EXISTS publish_account_traffic_state (
  platform TEXT PRIMARY KEY,
  synced_at TEXT,
  count INTEGER,
  error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS publish_account_traffic_identity (
  platform TEXT PRIMARY KEY,
  uid TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_account_traffic_lock (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner TEXT,
  until INTEGER
);
` },
  {
    version: 10,
    name: "publish-archive-notes",
    sql: `
CREATE TABLE IF NOT EXISTS publish_archive_notes (
  episode_id TEXT PRIMARY KEY,
  edits TEXT NOT NULL,
  FOREIGN KEY (episode_id) REFERENCES publish_episodes(id) ON DELETE CASCADE
);

DROP TABLE IF EXISTS publish_board_records;
`,
  },
  {
    version: 11,
    name: "library-target-platforms",
    sql: `
ALTER TABLE library_items ADD COLUMN target_platforms TEXT NOT NULL DEFAULT '[]';
`,
  },
  {
    version: 12,
    name: "remove-publish-site-and-zsz",
    sql: `
DROP TABLE IF EXISTS publish_site_daily;
DROP TABLE IF EXISTS publish_site_orders;
DROP TABLE IF EXISTS publish_site_campaigns;
DROP TABLE IF EXISTS publish_site_channels;
DELETE FROM publish_tasks WHERE platform = 'zsz';
DELETE FROM publish_metrics WHERE platform = 'zsz';
DELETE FROM publish_samples WHERE platform = 'zsz';
DELETE FROM publish_followers WHERE platform = 'zsz';
`,
  },
  {
    version: 13,
    name: "agent-run-usage-and-conversation-title",
    sql: `
ALTER TABLE agent_runs ADD COLUMN model TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN prompt_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN completion_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_runs ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN title_locked INTEGER NOT NULL DEFAULT 0;
`,
  },
];
