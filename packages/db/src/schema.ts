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
];
