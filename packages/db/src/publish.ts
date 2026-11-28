import {
  asNumber,
  asString,
  nowIso,
  parseJson,
  type DB,
  type Row,
} from "./helpers.js";

export interface PublishEpisode {
  id: string;
  episode: number | null;
  name: string;
  dir: string;
  schedule: string | null;
  createdAt: string;
  libraryItemId: number | null;
}

export interface PublishTask {
  episodeId: string;
  platform: string;
  state: string;
  detail: string;
  url: string | null;
  tabId: number | null;
  updatedAt: string;
  publishedAt: string | null;
  publishedTitle: string | null;
}

export interface PublishMetric {
  day: string;
  episodeId: string;
  platform: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
  extra: Record<string, unknown>;
  collectedAt: string;
}

export interface PublishFollower {
  day: string;
  platform: string;
  total: number | null;
  gain: number | null;
  loss: number | null;
  source: string;
  collectedAt: string;
}

export interface PublishSample {
  ts: string;
  episodeId: string;
  platform: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
}

export interface PublishLog {
  id: number;
  ts: string;
  episodeId: string;
  platform: string;
  action: string;
  result: string;
}

export interface PublishSnapshot {
  episodeId: string;
  takenAt: string;
  project: Record<string, unknown>;
}

export interface PublishSiteDay {
  day: string;
  reg: number | null;
  vip: number | null;
  orders: number | null;
  revenue: number | null;
  refund: number | null;
  paidUsers: number | null;
  visitors: number | null;
}

export interface PublishSiteOrder {
  id: string;
  title: string;
  amount: number | null;
  status: string;
  time: string | null;
  kind: string | null;
}

export interface PublishSiteChannel {
  source: string;
  label: string;
  reg: number | null;
  vip: number | null;
  orders: number | null;
  revenue: number | null;
  updatedAt: string;
}

export interface PublishAccountVideo {
  platform: string;
  id: string;
  title: string;
  url: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  favorites: number | null;
  shares: number | null;
  collectedAt: string;
  active: boolean;
}

function mapEpisode(row: Row): PublishEpisode {
  return {
    id: asString(row.id),
    episode: asNumber(row.episode),
    name: asString(row.name),
    dir: asString(row.dir),
    schedule: row.schedule == null ? null : asString(row.schedule),
    createdAt: asString(row.created_at),
    libraryItemId: asNumber(row.library_item_id),
  };
}

function mapTask(row: Row): PublishTask {
  return {
    episodeId: asString(row.episode_id),
    platform: asString(row.platform),
    state: asString(row.state, "pending"),
    detail: asString(row.detail),
    url: row.url == null ? null : asString(row.url),
    tabId: asNumber(row.tab_id),
    updatedAt: asString(row.updated_at),
    publishedAt: row.published_at == null ? null : asString(row.published_at),
    publishedTitle:
      row.published_title == null ? null : asString(row.published_title),
  };
}

function mapMetric(row: Row): PublishMetric {
  return {
    day: asString(row.day),
    episodeId: asString(row.episode_id),
    platform: asString(row.platform),
    views: asNumber(row.views),
    likes: asNumber(row.likes),
    comments: asNumber(row.comments),
    favorites: asNumber(row.favorites),
    shares: asNumber(row.shares),
    extra: parseJson<Record<string, unknown>>(row.extra, {}),
    collectedAt: asString(row.collected_at),
  };
}

function mapSample(row: Row): PublishSample {
  return {
    ts: asString(row.ts),
    episodeId: asString(row.episode_id),
    platform: asString(row.platform),
    views: asNumber(row.views),
    likes: asNumber(row.likes),
    comments: asNumber(row.comments),
    favorites: asNumber(row.favorites),
    shares: asNumber(row.shares),
  };
}

function mapFollower(row: Row): PublishFollower {
  return {
    day: asString(row.day),
    platform: asString(row.platform),
    total: asNumber(row.total),
    gain: asNumber(row.gain),
    loss: asNumber(row.loss),
    source: asString(row.source),
    collectedAt: asString(row.collected_at),
  };
}

function mapLog(row: Row): PublishLog {
  return {
    id: Number(row.id),
    ts: asString(row.ts),
    episodeId: asString(row.episode_id),
    platform: asString(row.platform),
    action: asString(row.action),
    result: asString(row.result),
  };
}

export class PublishRepository {
  constructor(private readonly db: DB) {}

  /** Raw handle for the one-off legacy data migrator. */
  get database(): DB {
    return this.db;
  }

  upsertEpisode(input: {
    id: string;
    episode?: number | null;
    name: string;
    dir: string;
    schedule?: string | null;
    libraryItemId?: number | null;
    createdAt?: string;
  }): PublishEpisode {
    this.db
      .prepare(
        `INSERT INTO publish_episodes
          (id, episode, name, dir, schedule, created_at, library_item_id)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           episode=excluded.episode,
           name=excluded.name,
           dir=excluded.dir,
           schedule=excluded.schedule,
           library_item_id=COALESCE(excluded.library_item_id, publish_episodes.library_item_id)`,
      )
      .run(
        input.id,
        input.episode ?? null,
        input.name,
        input.dir,
        input.schedule ?? null,
        input.createdAt ?? nowIso(),
        input.libraryItemId ?? null,
      );
    return this.getEpisode(input.id) as PublishEpisode;
  }

  episodes(): PublishEpisode[] {
    return (
      this.db
        .prepare("SELECT * FROM publish_episodes ORDER BY created_at DESC")
        .all() as Row[]
    ).map(mapEpisode);
  }

  getEpisode(id: string): PublishEpisode | null {
    const row = this.db
      .prepare("SELECT * FROM publish_episodes WHERE id=?")
      .get(id) as Row | undefined;
    return row ? mapEpisode(row) : null;
  }

  episodeByLibraryItem(libraryItemId: number): PublishEpisode | null {
    const row = this.db
      .prepare("SELECT * FROM publish_episodes WHERE library_item_id=?")
      .get(libraryItemId) as Row | undefined;
    return row ? mapEpisode(row) : null;
  }

  getTask(episodeId: string, platform: string): PublishTask | null {
    const row = this.db
      .prepare(
        "SELECT * FROM publish_tasks WHERE episode_id=? AND platform=?",
      )
      .get(episodeId, platform) as Row | undefined;
    return row ? mapTask(row) : null;
  }

  getTasks(episodeId: string): PublishTask[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_tasks WHERE episode_id=? ORDER BY rowid",
        )
        .all(episodeId) as Row[]
    ).map(mapTask);
  }

  listTasks(options: { episodeId?: string; state?: string; limit?: number } = {}): PublishTask[] {
    const params: Array<string | number> = [];
    const where: string[] = [];
    if (options.episodeId) {
      where.push("episode_id=?");
      params.push(options.episodeId);
    }
    if (options.state) {
      where.push("state=?");
      params.push(options.state);
    }
    params.push(Math.min(Math.max(options.limit ?? 200, 1), 1000));
    return (
      this.db
        .prepare(
          `SELECT * FROM publish_tasks ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
           ORDER BY updated_at DESC, rowid DESC LIMIT ?`,
        )
        .all(...params) as Row[]
    ).map(mapTask);
  }

  setTask(
    episodeId: string,
    platform: string,
    state: string,
    detail = "",
    extra: {
      url?: string | null;
      tabId?: number | null;
      publishedAt?: string | null;
      publishedTitle?: string | null;
    } = {},
  ): boolean {
    const old = this.getTask(episodeId, platform);
    this.db
      .prepare(
        `INSERT INTO publish_tasks
          (episode_id, platform, state, detail, url, tab_id, updated_at, published_at, published_title)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(episode_id, platform) DO UPDATE SET
           state=excluded.state,
           detail=excluded.detail,
           url=COALESCE(excluded.url, publish_tasks.url),
           tab_id=COALESCE(excluded.tab_id, publish_tasks.tab_id),
           updated_at=excluded.updated_at,
           published_at=COALESCE(excluded.published_at, publish_tasks.published_at),
           published_title=COALESCE(excluded.published_title, publish_tasks.published_title)`,
      )
      .run(
        episodeId,
        platform,
        state,
        detail,
        extra.url ?? null,
        extra.tabId ?? null,
        nowIso(),
        extra.publishedAt ?? null,
        extra.publishedTitle ?? null,
      );
    return !old || old.state !== state || old.detail !== detail;
  }

  metricsOn(episodeId: string, day: string): PublishMetric[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_metrics WHERE episode_id=? AND day=? ORDER BY platform",
        )
        .all(episodeId, day) as Row[]
    ).map(mapMetric);
  }

  prevMetric(
    episodeId: string,
    platform: string,
    day: string,
  ): PublishMetric | null {
    const row = this.db
      .prepare(
        `SELECT * FROM publish_metrics
          WHERE episode_id=? AND platform=? AND day<?
          ORDER BY day DESC LIMIT 1`,
      )
      .get(episodeId, platform, day) as Row | undefined;
    return row ? mapMetric(row) : null;
  }

  metricsForEpisode(episodeId: string, limit = 200): PublishMetric[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_metrics WHERE episode_id=? ORDER BY day DESC, platform LIMIT ?",
        )
        .all(episodeId, limit) as Row[]
    ).map(mapMetric);
  }

  hasMetricsBetween(fromDay: string, toDay: string): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 AS found FROM publish_metrics WHERE day>=? AND day<=? LIMIT 1",
        )
        .get(fromDay, toDay),
    );
  }

  allMetrics(limit = 5000): PublishMetric[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_metrics ORDER BY day DESC, episode_id, platform LIMIT ?",
        )
        .all(limit) as Row[]
    ).map(mapMetric);
  }

  allSamples(limit = 20000): PublishSample[] {
    return (
      this.db
        .prepare("SELECT * FROM publish_samples ORDER BY ts LIMIT ?")
        .all(Math.min(Math.max(limit, 1), 50000)) as Row[]
    ).map(mapSample);
  }

  samplesForEpisode(episodeId: string, limit = 5000): PublishSample[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_samples WHERE episode_id=? ORDER BY ts LIMIT ?",
        )
        .all(episodeId, Math.min(Math.max(limit, 1), 20000)) as Row[]
    ).map(mapSample);
  }

  sampleAt(
    episodeId: string,
    platform: string,
    ts: string,
  ): PublishSample | null {
    const row = this.db
      .prepare(
        `SELECT * FROM publish_samples
          WHERE episode_id=? AND platform=? AND ts<=?
          ORDER BY ts DESC LIMIT 1`,
      )
      .get(episodeId, platform, ts) as Row | undefined;
    return row ? mapSample(row) : null;
  }

  metricAt(
    episodeId: string,
    platform: string,
    day: string,
  ): PublishMetric | null {
    const row = this.db
      .prepare(
        `SELECT * FROM publish_metrics
          WHERE episode_id=? AND platform=? AND day<=?
          ORDER BY day DESC LIMIT 1`,
      )
      .get(episodeId, platform, day) as Row | undefined;
    return row ? mapMetric(row) : null;
  }

  followerAt(platform: string, day: string): PublishFollower | null {
    const row = this.db
      .prepare(
        `SELECT * FROM publish_followers
          WHERE platform=? AND day<=?
          ORDER BY day DESC LIMIT 1`,
      )
      .get(platform, day) as Row | undefined;
    return row ? mapFollower(row) : null;
  }

  siteCampaign(name: string) {
    const row = this.db
      .prepare("SELECT * FROM publish_site_campaigns WHERE campaign=?")
      .get(name) as Row | undefined;
    if (!row) return null;
    return {
      campaign: asString(row.campaign),
      sources: asString(row.sources),
      reg: asNumber(row.reg),
      vip: asNumber(row.vip),
      orders: asNumber(row.orders),
      revenue: asNumber(row.revenue),
      updatedAt: asString(row.updated_at),
    };
  }

  siteSum(fromDay: string, toDay: string, includeStart = false) {
    const row = this.db
      .prepare(
        `SELECT SUM(reg) AS reg, SUM(vip) AS vip, SUM(orders) AS orders,
                SUM(revenue) AS revenue, SUM(refund) AS refund
         FROM publish_site_daily
         WHERE day ${includeStart ? ">=" : ">"} ? AND day <= ?`,
      )
      .get(fromDay, toDay) as Row | undefined;
    if (!row) return null;
    return {
      reg: asNumber(row.reg),
      vip: asNumber(row.vip),
      orders: asNumber(row.orders),
      revenue: asNumber(row.revenue),
      refund: asNumber(row.refund),
    };
  }

  saveMetric(
    day: string,
    episodeId: string,
    platform: string,
    metrics: {
      views?: number | null;
      likes?: number | null;
      comments?: number | null;
      favorites?: number | null;
      shares?: number | null;
      extra?: Record<string, unknown>;
    },
  ): void {
    const now = nowIso();
    this.db
      .prepare(
        `INSERT OR REPLACE INTO publish_samples
          (ts, episode_id, platform, views, likes, comments, favorites, shares)
         VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        now.slice(0, 16),
        episodeId,
        platform,
        metrics.views ?? null,
        metrics.likes ?? null,
        metrics.comments ?? null,
        metrics.favorites ?? null,
        metrics.shares ?? null,
      );
    this.db
      .prepare(
        `INSERT INTO publish_metrics
          (day, episode_id, platform, views, likes, comments, favorites, shares, extra, collected_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(day, episode_id, platform) DO UPDATE SET
           views=excluded.views, likes=excluded.likes, comments=excluded.comments,
           favorites=excluded.favorites, shares=excluded.shares,
           extra=excluded.extra, collected_at=excluded.collected_at`,
      )
      .run(
        day,
        episodeId,
        platform,
        metrics.views ?? null,
        metrics.likes ?? null,
        metrics.comments ?? null,
        metrics.favorites ?? null,
        metrics.shares ?? null,
        JSON.stringify(metrics.extra ?? {}),
        now,
      );
  }

  saveSnapshot(
    episodeId: string,
    project: Record<string, unknown>,
    overwrite = false,
  ): void {
    if (
      !overwrite &&
      this.db
        .prepare("SELECT 1 FROM publish_snapshots WHERE episode_id=?")
        .get(episodeId)
    )
      return;
    this.db
      .prepare(
        "INSERT OR REPLACE INTO publish_snapshots (episode_id, taken_at, project) VALUES (?,?,?)",
      )
      .run(episodeId, nowIso(), JSON.stringify(project));
  }

  getSnapshot(episodeId: string): PublishSnapshot | null {
    const row = this.db
      .prepare("SELECT * FROM publish_snapshots WHERE episode_id=?")
      .get(episodeId) as Row | undefined;
    if (!row) return null;
    return {
      episodeId: asString(row.episode_id),
      takenAt: asString(row.taken_at),
      project: parseJson<Record<string, unknown>>(row.project, {}),
    };
  }

  saveFollowers(
    platform: string,
    result: {
      total: number;
      todayNet?: number | null;
      history?: Array<{
        day: string;
        total?: number | null;
        net?: number | null;
        gain?: number | null;
        loss?: number | null;
      }>;
    },
  ): number {
    const day = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
    }).format(new Date());
    const upsert = this.db.prepare(
      `INSERT INTO publish_followers
        (day, platform, total, gain, loss, source, collected_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(day, platform) DO UPDATE SET
         total=excluded.total,
         gain=COALESCE(excluded.gain, publish_followers.gain),
         loss=COALESCE(excluded.loss, publish_followers.loss),
         source=excluded.source,
         collected_at=excluded.collected_at`,
    );
    const now = nowIso();
    upsert.run(day, platform, result.total, null, null, "live", now);
    let history = (result.history ?? [])
      .filter((row) => row.day < day)
      .sort((a, b) => (a.day < b.day ? 1 : -1));
    if (history.length && history[0]?.total == null) {
      let running = result.total - (result.todayNet ?? 0);
      history = history.map((row) => {
        const next = { ...row, total: running };
        running -= row.net ?? 0;
        return next;
      });
    }
    const source = this.db.prepare(
      "SELECT source FROM publish_followers WHERE day=? AND platform=?",
    );
    let saved = 0;
    for (const row of history) {
      if (row.total == null) continue;
      if (
        (source.get(row.day, platform) as Row | undefined)?.source ===
        "live"
      )
        continue;
      upsert.run(
        row.day,
        platform,
        row.total,
        row.gain ?? (row.net != null && row.net > 0 ? row.net : null),
        row.loss ?? null,
        "backfill",
        now,
      );
      saved++;
    }
    return saved;
  }

  followers(
    options: { days?: number; platform?: string; limit?: number } = {},
  ): PublishFollower[] {
    const params: Array<string | number> = [];
    const where: string[] = [];
    if (options.platform) {
      where.push("platform=?");
      params.push(options.platform);
    }
    if (options.days != null) {
      where.push("day >= date('now','localtime',?)");
      params.push(`-${Math.min(Math.max(options.days, 1), 3650)} day`);
    }
    let sql = "SELECT * FROM publish_followers";
    if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
    sql += " ORDER BY day LIMIT ?";
    params.push(Math.min(Math.max(options.limit ?? 20000, 1), 50000));
    return (this.db.prepare(sql).all(...params) as Row[]).map(mapFollower);
  }

  acquireSiteLock(owner: string, until: number): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (Number(this.getMeta("siteSyncUntil") || 0) > Date.now()) {
        this.db.exec("ROLLBACK");
        return false;
      }
      this.setMeta("siteSyncUntil", String(until));
      this.setMeta("siteSyncOwner", owner);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  siteLockOwned(owner: string): boolean {
    return (
      this.getMeta("siteSyncOwner") === owner &&
      Number(this.getMeta("siteSyncUntil") || 0) > Date.now()
    );
  }

  releaseSiteLock(owner: string): void {
    if (this.getMeta("siteSyncOwner") !== owner) return;
    this.setMeta("siteSyncUntil", "0");
    this.setMeta("siteSyncOwner", "");
  }

  private assertSiteShop(shopName: string): void {
    const bound = this.getMeta("siteShopName");
    const count = this.db
      .prepare("SELECT COUNT(*) c FROM publish_site_daily")
      .get() as Row;
    if (
      !shopName ||
      (bound && bound !== shopName) ||
      (!bound && Number(count.c ?? 0) > 0)
    )
      throw new Error(
        "销售数据库店铺不一致，请使用独立数据库，原数据未改动",
      );
  }

  saveXiaoeDays(
    rows: Array<{
      day: string;
      orders: number;
      revenue: number;
      refund: number;
      paidUsers: number;
      visitors: number;
    }>,
    shopName: string,
  ): void {
    this.assertSiteShop(shopName);
    const upsert = this.db.prepare(
      `INSERT INTO publish_site_daily
        (day,reg,vip,orders,revenue,refund,paid_users,visitors)
       VALUES (?,NULL,NULL,?,?,?,?,?)
       ON CONFLICT(day) DO UPDATE SET
        reg=NULL,vip=NULL,orders=excluded.orders,revenue=excluded.revenue,
        refund=excluded.refund,paid_users=excluded.paid_users,visitors=excluded.visitors`,
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows)
        upsert.run(
          row.day,
          row.orders,
          row.revenue,
          row.refund,
          row.paidUsers,
          row.visitors,
        );
      this.setMeta("siteSyncedAt", nowIso());
      this.setMeta("siteSyncedDay", rows.at(-1)?.day ?? "");
      this.setMeta("siteCampaigns", "off");
      this.setMeta("siteShopName", shopName);
      this.setMeta("siteError", "");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveXiaoeLive(
    row: {
      day: string;
      orders: number;
      revenue: number;
      refund: number | null;
      paidUsers: number;
      visitors: number;
    },
    orders: Array<{
      id: string;
      title: string;
      amount: number;
      status: string;
      time: string;
      kind: string;
    }> | null,
    shopName: string,
    { ordersError = "" }: { ordersError?: string } = {},
  ): void {
    this.assertSiteShop(shopName);
    const at = nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO publish_site_daily
            (day,reg,vip,orders,revenue,refund,paid_users,visitors)
           VALUES (?,NULL,NULL,?,?,?,?,?)
           ON CONFLICT(day) DO UPDATE SET
            reg=NULL,vip=NULL,orders=excluded.orders,revenue=excluded.revenue,
            refund=excluded.refund,paid_users=excluded.paid_users,visitors=excluded.visitors`,
        )
        .run(
          row.day,
          row.orders,
          row.revenue,
          row.refund,
          row.paidUsers,
          row.visitors,
        );
      if (orders !== null) {
        this.db.exec("DELETE FROM publish_site_orders");
        const insert = this.db.prepare(
          `INSERT INTO publish_site_orders
            (id,title,amount,status,time,kind)
           VALUES (?,?,?,?,?,?)`,
        );
        for (const order of orders)
          insert.run(
            order.id,
            order.title,
            order.amount,
            order.status,
            order.time,
            order.kind,
          );
        this.setMeta("siteOrdersSyncedAt", at);
        this.setMeta("siteOrdersError", "");
      } else {
        this.setMeta(
          "siteOrdersError",
          String(ordersError || "订单暂未读取成功")
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .slice(0, 200),
        );
      }
      this.setMeta("siteShopName", shopName);
      this.setMeta("siteLiveSyncedAt", at);
      this.setMeta("siteSyncedAt", at);
      this.setMeta("siteSyncedDay", row.day);
      this.setMeta("siteError", "");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveSiteDays(
    rows: Array<{
      day: string;
      reg: number | null;
      vip: number | null;
      orders: number | null;
      revenue: number | null;
    }>,
  ): void {
    const statement = this.db.prepare(
      `INSERT INTO publish_site_daily(day,reg,vip,orders,revenue)
       VALUES (?,?,?,?,?)
       ON CONFLICT(day) DO UPDATE SET
        reg=excluded.reg,vip=excluded.vip,
        orders=excluded.orders,revenue=excluded.revenue`,
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows)
        statement.run(
          row.day,
          row.reg,
          row.vip,
          row.orders,
          row.revenue,
        );
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveSiteChannels(
    rows: Array<{
      source: string;
      label: string;
      reg: number;
      vip: number;
      orders: number;
      revenue: number;
    }>,
  ): void {
    const statement = this.db.prepare(
      `INSERT OR REPLACE INTO publish_site_channels
        (source,label,reg,vip,orders,revenue,updated_at)
       VALUES (?,?,?,?,?,?,?)`,
    );
    const now = nowIso();
    for (const row of rows)
      statement.run(
        row.source,
        row.label,
        row.reg,
        row.vip,
        row.orders,
        row.revenue,
        now,
      );
  }

  saveSiteCampaigns(
    rows: Array<{
      campaign: string;
      sources: string;
      reg: number;
      vip: number;
      orders: number;
      revenue: number;
    }>,
  ): void {
    const statement = this.db.prepare(
      `INSERT OR REPLACE INTO publish_site_campaigns
        (campaign,sources,reg,vip,orders,revenue,updated_at)
       VALUES (?,?,?,?,?,?,?)`,
    );
    const now = nowIso();
    for (const row of rows)
      statement.run(
        row.campaign,
        row.sources,
        row.reg,
        row.vip,
        row.orders,
        row.revenue,
        now,
      );
  }

  siteOrders(limit = 100): PublishSiteOrder[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_site_orders ORDER BY time DESC, id DESC LIMIT ?",
        )
        .all(Math.min(Math.max(limit, 1), 500)) as Row[]
    ).map((row) => ({
      id: asString(row.id),
      title: asString(row.title),
      amount: asNumber(row.amount),
      status: asString(row.status),
      time: row.time == null ? null : asString(row.time),
      kind: row.kind == null ? null : asString(row.kind),
    }));
  }

  siteCampaigns(): Array<{
    campaign: string;
    sources: string;
    reg: number | null;
    vip: number | null;
    orders: number | null;
    revenue: number | null;
    updatedAt: string;
  }> {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_site_campaigns ORDER BY reg DESC",
        )
        .all() as Row[]
    ).map((row) => ({
      campaign: asString(row.campaign),
      sources: asString(row.sources),
      reg: asNumber(row.reg),
      vip: asNumber(row.vip),
      orders: asNumber(row.orders),
      revenue: asNumber(row.revenue),
      updatedAt: asString(row.updated_at),
    }));
  }

  siteChannels(): PublishSiteChannel[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_site_channels ORDER BY revenue DESC, source",
        )
        .all() as Row[]
    ).map((row) => ({
      source: asString(row.source),
      label: asString(row.label),
      reg: asNumber(row.reg),
      vip: asNumber(row.vip),
      orders: asNumber(row.orders),
      revenue: asNumber(row.revenue),
      updatedAt: asString(row.updated_at),
    }));
  }

  accountVideos(options: { platform?: string; limit?: number } = {}): PublishAccountVideo[] {
    const params: Array<string | number> = [];
    let sql = "SELECT * FROM publish_account_videos";
    if (options.platform) {
      sql += " WHERE platform=?";
      params.push(options.platform);
    }
    sql += " ORDER BY published_at DESC, collected_at DESC LIMIT ?";
    params.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    return (this.db.prepare(sql).all(...params) as Row[]).map((row) => ({
      platform: asString(row.platform),
      id: asString(row.id),
      title: asString(row.title),
      url: asString(row.url),
      publishedAt: row.published_at == null ? null : asString(row.published_at),
      views: asNumber(row.views),
      likes: asNumber(row.likes),
      comments: asNumber(row.comments),
      favorites: asNumber(row.favorites),
      shares: asNumber(row.shares),
      collectedAt: asString(row.collected_at),
      active: Number(row.active ?? 0) === 1,
    }));
  }

  saveAccountVideos(
    platform: string,
    rows: Array<{
      id: string;
      title: string;
      url: string;
      publishedAt?: string | null;
      views?: number | null;
      likes?: number | null;
      comments?: number | null;
      favorites?: number | null;
      shares?: number | null;
      extra?: Record<string, unknown>;
    }>,
    now = new Date().toISOString(),
    uid: string | null = null,
  ): void {
    if (!Array.isArray(rows)) throw new Error("作品列表格式不对");
    const ids = new Set<string>();
    const fields = [
      "views",
      "likes",
      "comments",
      "favorites",
      "shares",
    ] as const;
    for (const row of rows) {
      if (
        !row ||
        typeof row.id !== "string" ||
        !row.id ||
        ids.has(row.id) ||
        typeof row.title !== "string" ||
        !/^https:\/\//.test(row.url || "") ||
        (row.publishedAt &&
          !Number.isFinite(Date.parse(row.publishedAt)))
      )
        throw new Error("作品信息无效或重复");
      for (const key of fields)
        if (
          row[key] != null &&
          (!Number.isSafeInteger(row[key]) || row[key]! < 0)
        )
          throw new Error("作品流量数字无效");
      ids.add(row.id);
    }
    const day = new Date(Date.parse(now) + 8 * 3600e3)
      .toISOString()
      .slice(0, 10);
    const upsert = this.db.prepare(
      `INSERT INTO publish_account_videos
        (platform,id,title,url,published_at,views,likes,comments,favorites,shares,extra,collected_at,active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(platform,id) DO UPDATE SET
        title=excluded.title,url=excluded.url,published_at=excluded.published_at,
        views=excluded.views,likes=excluded.likes,comments=excluded.comments,
        favorites=excluded.favorites,shares=excluded.shares,extra=excluded.extra,
        collected_at=excluded.collected_at,active=1`,
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (uid) {
        const binding = this.db
          .prepare(
            "SELECT uid FROM publish_account_traffic_identity WHERE platform=?",
          )
          .get(platform) as Row | undefined;
        if (binding?.uid && asString(binding.uid) !== uid)
          throw new Error(
            "B站登录账号与历史数据不一致，请切回原账号或新增账号",
          );
        if (
          this.db
            .prepare(
              "SELECT 1 FROM publish_account_traffic_identity WHERE uid=? AND platform<>?",
            )
            .get(uid, platform)
        )
          throw new Error("B站登录账号已被另一个流量账号使用");
        this.db
          .prepare(
            "INSERT OR IGNORE INTO publish_account_traffic_identity(platform,uid) VALUES (?,?)",
          )
          .run(platform, uid);
      }
      this.db
        .prepare(
          "UPDATE publish_account_videos SET active=0 WHERE platform=?",
        )
        .run(platform);
      for (const row of rows)
        upsert.run(
          platform,
          row.id,
          row.title,
          row.url,
          row.publishedAt || null,
          ...fields.map((key) => row[key] ?? null),
          JSON.stringify(row.extra || {}),
          now,
        );
      const views = rows.every((row) => row.views != null)
        ? rows.reduce((total, row) => total + row.views!, 0)
        : null;
      this.db
        .prepare(
          `INSERT INTO publish_account_traffic_daily
            (day,platform,views,videos,collected_at)
           VALUES (?,?,?,?,?)
           ON CONFLICT(day,platform) DO UPDATE SET
            views=excluded.views,videos=excluded.videos,collected_at=excluded.collected_at`,
        )
        .run(day, platform, views, rows.length, now);
      this.db
        .prepare(
          `INSERT INTO publish_account_traffic_state
            (platform,synced_at,count,error)
           VALUES (?,?,?, '')
           ON CONFLICT(platform) DO UPDATE SET
            synced_at=excluded.synced_at,count=excluded.count,error=''`,
        )
        .run(platform, now, rows.length);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  accountLock(): { owner: string; until: number } | null {
    const row = this.db
      .prepare(
        "SELECT owner, until FROM publish_account_traffic_lock WHERE id=1",
      )
      .get() as Row | undefined;
    return row
      ? {
          owner: asString(row.owner),
          until: Number(row.until ?? 0),
        }
      : null;
  }

  acquireAccountLock(owner: string, until: number): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.accountLock();
      if (current && current.until > Date.now())
        throw new Error("账号流量采集正在进行");
      this.db
        .prepare(
          `INSERT INTO publish_account_traffic_lock(id,owner,until)
           VALUES (1,?,?)
           ON CONFLICT(id) DO UPDATE SET
            owner=excluded.owner,until=excluded.until`,
        )
        .run(owner, until);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  releaseAccountLock(owner: string): void {
    this.db
      .prepare(
        "DELETE FROM publish_account_traffic_lock WHERE id=1 AND owner=?",
      )
      .run(owner);
  }

  setAccountTrafficError(platform: string, error: string): void {
    this.db
      .prepare(
        `INSERT INTO publish_account_traffic_state(platform,error)
         VALUES (?,?)
         ON CONFLICT(platform) DO UPDATE SET error=excluded.error`,
      )
      .run(platform, error);
  }

  accountTraffic(ids: string[]) {
    if (!ids.length) return { videos: [], history: [], statuses: [] };
    const placeholders = ids.map(() => "?").join(",");
    const videos = (
      this.db
        .prepare(
          `SELECT * FROM publish_account_videos
            WHERE active=1 AND platform IN (${placeholders})
            ORDER BY published_at DESC, platform, id`,
        )
        .all(...ids) as Row[]
    ).map((row) => ({
      platform: asString(row.platform),
      id: asString(row.id),
      title: asString(row.title),
      url: asString(row.url),
      publishedAt:
        row.published_at == null ? null : asString(row.published_at),
      views: asNumber(row.views),
      likes: asNumber(row.likes),
      comments: asNumber(row.comments),
      favorites: asNumber(row.favorites),
      shares: asNumber(row.shares),
      collectedAt: asString(row.collected_at),
    }));
    const history = (
      this.db
        .prepare(
          `SELECT day, platform, views, videos
             FROM publish_account_traffic_daily
            WHERE platform IN (${placeholders})
              AND day >= date('now','-30 day')
            ORDER BY day, platform`,
        )
        .all(...ids) as Row[]
    ).map((row) => ({
      day: asString(row.day),
      platform: asString(row.platform),
      views: asNumber(row.views),
      videos: asNumber(row.videos),
    }));
    const saved = (
      this.db
        .prepare(
          `SELECT platform AS id, synced_at AS syncedAt, count, error
             FROM publish_account_traffic_state
            WHERE platform IN (${placeholders})`,
        )
        .all(...ids) as Row[]
    ).map((row) => ({
      id: asString(row.id),
      syncedAt: row.syncedAt == null ? null : asString(row.syncedAt),
      count: asNumber(row.count) ?? 0,
      error: asString(row.error),
    }));
    return {
      videos,
      history,
      statuses: ids.map(
        (id) =>
          saved.find((row) => row.id === id) ?? {
            id,
            syncedAt: null,
            count: 0,
            error: "",
          },
      ),
    };
  }

  siteDaily(days = 90): PublishSiteDay[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_site_daily ORDER BY day DESC LIMIT ?",
        )
        .all(days) as Row[]
    )
      .map((row) => ({
        day: asString(row.day),
        reg: asNumber(row.reg),
        vip: asNumber(row.vip),
        orders: asNumber(row.orders),
        revenue: asNumber(row.revenue),
        refund: asNumber(row.refund),
        paidUsers: asNumber(row.paid_users),
        visitors: asNumber(row.visitors),
      }))
      .reverse();
  }

  log(
    episodeId: string,
    platform: string,
    action: string,
    result = "",
  ): void {
    this.db
      .prepare(
        "INSERT INTO publish_logs (ts, episode_id, platform, action, result) VALUES (?,?,?,?,?)",
      )
      .run(
        nowIso(),
        episodeId,
        platform,
        action,
        String(result).slice(0, 2000),
      );
  }

  recentLogsAll(limit = 14): PublishLog[] {
    return (
      this.db
        .prepare("SELECT * FROM publish_logs ORDER BY id DESC LIMIT ?")
        .all(Math.min(Math.max(limit, 1), 500)) as Row[]
    ).map((row) => ({
      id: Number(row.id),
      ts: asString(row.ts),
      episodeId: asString(row.episode_id),
      platform: asString(row.platform),
      action: asString(row.action),
      result: asString(row.result),
    }));
  }

  recentLogs(episodeId: string, limit = 40): PublishLog[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM publish_logs WHERE episode_id=? ORDER BY id DESC LIMIT ?",
        )
        .all(episodeId, limit) as Row[]
    )
      .map(mapLog)
      .reverse();
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM publish_meta WHERE key=?")
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO publish_meta (key, value) VALUES (?,?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      )
      .run(key, String(value));
  }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare("SELECT value FROM publish_settings WHERE key=?")
      .get(key) as { value?: string } | undefined;
    if (!row?.value) return fallback;
    return parseJson<T>(row.value, fallback);
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO publish_settings (key, value) VALUES (?,?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      )
      .run(key, JSON.stringify(value));
  }

  counts(): Record<string, number> {
    const tables = [
      "publish_episodes",
      "publish_tasks",
      "publish_metrics",
      "publish_samples",
      "publish_followers",
      "publish_logs",
      "publish_site_daily",
      "publish_site_orders",
      "publish_account_videos",
    ];
    const output: Record<string, number> = {};
    for (const table of tables) {
      const row = this.db
        .prepare(`SELECT COUNT(*) AS n FROM ${table}`)
        .get() as { n?: number } | undefined;
      output[table.replace(/^publish_/, "")] = Number(row?.n ?? 0);
    }
    return output;
  }
}
