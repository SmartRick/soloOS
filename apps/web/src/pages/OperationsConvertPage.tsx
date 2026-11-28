import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  type LegacyPublishConvert,
  type LegacyPublishEpisode,
} from "../api";
import { LegacyShadow } from "../components/LegacyShadow";
import { LegacyColumnChart } from "../components/LegacyColumnChart";
import { fmt, when } from "../components/publish-format";
import { LEGACY_PLATFORM_NAMES } from "../components/legacy-names";

const fmtN = (value: number | null | undefined): string =>
  value == null ? "–" : fmt(value);
const pct = (a: number, b: number, digits = 0): string =>
  b ? `${((a / b) * 100).toFixed(digits)}%` : "–";
const salesMoney = (value: number | null | undefined): string =>
  value == null
    ? "–"
    : `¥${value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
const salesTotal = (
  rows: LegacyPublishConvert["site"]["days"],
  key: "orders" | "revenue" | "refund",
): number | null =>
  rows.length &&
  rows.every(
    (row) => row[key] != null && Number.isFinite(row[key] as number),
  )
    ? rows.reduce(
        (total, row) => total + Math.round((row[key] as number) * 100),
        0,
      ) / 100
    : null;
const salesUpdated = (value: string | null): string =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(value))
    : "未同步";

function sum<T extends Record<string, unknown>>(
  rows: T[],
  key: keyof T,
): number {
  return rows.reduce(
    (total, row) => total + (Number(row[key]) || 0),
    0,
  );
}

function Delta({ current, previous }: { current: number; previous: number }) {
  if (!previous)
    return <span style={{ color: "var(--t3)" }}>前 7 天没有数据</span>;
  const change = ((current - previous) / previous) * 100;
  return (
    <>
      <span className={`pill ${change >= 0 ? "up" : "down"}`}>
        {change >= 0 ? "↑" : "↓"} {Math.abs(change).toFixed(0)}%
      </span>
      <span style={{ color: "var(--t3)" }}>较前 7 天 {fmt(previous)}</span>
    </>
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <div className="sec">
        <h2>{title}</h2>
        <span className="note">{note ?? ""}</span>
      </div>
      {children}
    </>
  );
}

function Tile({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="panel tile">
      <div className="lab">{label}</div>
      <div className="val">{value}</div>
      <div className="dl">{children ?? ""}</div>
    </div>
  );
}

function SalesPeriods({
  sales,
}: {
  sales: NonNullable<LegacyPublishConvert["site"]["sales"]>;
}) {
  const periods = [
    ["today", "当天"],
    ["week", "近 7 天"],
    ["month", "近 30 天"],
  ] as const;
  return (
    <div className="sales-periods">
      {periods.map(([key, label]) => {
        const period = sales.periods[key];
        return (
          <section className="sales-period" aria-label={label} key={key}>
            <h4>
              {label}
              {key === "today" ? (
                <span className="sales-live">进行中</span>
              ) : null}
            </h4>
            <dl>
              <div className="sales-paid">
                <dt>支付金额</dt>
                <dd>{salesMoney(period.revenue)}</dd>
              </div>
              <div>
                <dt>支付订单</dt>
                <dd>{fmtN(period.orders)}</dd>
              </div>
              <div>
                <dt>退款金额</dt>
                <dd>{salesMoney(period.refund)}</dd>
              </div>
              <div>
                <dt>支付净额</dt>
                <dd>{salesMoney(period.net)}</dd>
              </div>
            </dl>
          </section>
        );
      })}
    </div>
  );
}

function SalesOrders({
  sales,
  limit,
}: {
  sales: NonNullable<LegacyPublishConvert["site"]["sales"]>;
  limit: number;
}) {
  const orders = sales.recentOrders.slice(0, limit);
  return (
    <>
      {sales.ordersError ? (
        <p className="sales-error" role="status">
          {sales.ordersError}
        </p>
      ) : null}
      {orders.length ? (
        <ol className="sales-orders">
          {orders.map((order) => (
            <li key={order.id} data-sales-order={order.id}>
              <div className="sales-order-title" title={order.title}>
                {order.title}
              </div>
              <b>{salesMoney(order.amount)}</b>
              <time>{order.time?.slice(5, 16) || "–"}</time>
              <span
                className={`sales-state ${
                  [
                    "paid",
                    "pending",
                    "closed",
                    "refunded",
                    "refunding",
                    "partial_refund",
                  ].includes(order.kind ?? "")
                    ? order.kind
                    : ""
                }`}
              >
                {order.status}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="sales-empty">
          {sales.ordersSyncedAt ? "暂无订单" : "订单未同步"}
        </div>
      )}
    </>
  );
}

function SalesView({
  data,
  PN,
  onSync,
  busy,
}: {
  data: LegacyPublishConvert;
  PN: Record<string, string>;
  onSync: () => void;
  busy: boolean;
}) {
  const sales = data.site.sales;
  const days = data.site.days;
  const title = (
    <div className="sales-page-title">
      <div className="h1">{PN.zsz}销售</div>
      <time>
        {sales?.today ?? ""} · 更新 {salesUpdated(sales?.syncedAt ?? null)}
      </time>
      <button
        type="button"
        className="btn pri"
        disabled={busy}
        onClick={onSync}
      >
        同步{PN.zsz}数据
      </button>
    </div>
  );

  if (!sales) {
    if (!days.length)
      return (
        <>
          {title}
          <div className="panel empty">未同步</div>
          <div className="btns" style={{ marginTop: 18 }}>
            <button
              type="button"
              className="btn pri"
              disabled={busy}
              onClick={onSync}
            >
              同步{PN.zsz}数据
            </button>
          </div>
        </>
      );
    const end = days[days.length - 1]!.day;
    const start = new Date(`${end}T12:00:00`);
    start.setDate(start.getDate() - 6);
    const key = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const week = days.filter(
      (row) => row.day >= key(start) && row.day <= end,
    );
    const total = (field: "orders" | "revenue" | "refund") =>
      week.length === 7 ? salesTotal(week, field) : null;
    const revenue = total("revenue");
    const refund = total("refund");
    const net =
      revenue != null && refund != null
        ? Math.round((revenue - refund) * 100) / 100
        : null;
    return (
      <>
        {title}
        <Section title="近 7 天" note={`截至 ${end}`} />
        <div className="grid g4">
          <Tile label="支付订单" value={fmtN(total("orders"))} />
          <Tile label="支付金额" value={salesMoney(revenue)} />
          <Tile label="退款金额" value={salesMoney(refund)} />
          <Tile
            label="支付净额"
            value={salesMoney(net)}
          >
            支付金额减当日退款，非结算到账
          </Tile>
        </div>
        <div className="grid g2" style={{ marginTop: "var(--gap)" }}>
          <div className="panel">
            <div className="ph">
              <h3>每日支付金额</h3>
            </div>
            <LegacyColumnChart
              rows={days
                .filter((row) => row.revenue != null)
                .map((row) => ({
                  x: row.day.slice(5),
                  y: row.revenue,
                }))}
              unit="¥"
            />
          </div>
          <div className="panel">
            <div className="ph">
              <h3>每日支付订单</h3>
            </div>
            <LegacyColumnChart
              rows={days
                .filter((row) => row.orders != null)
                .map((row) => ({
                  x: row.day.slice(5),
                  y: row.orders,
                }))}
            />
          </div>
        </div>
        <Section title="每日销售" />
        <div className="panel">
          <div className="tw">
            <table aria-label="每日销售数据">
              <thead>
                <tr>
                  <th scope="col">日期</th>
                  <th scope="col" className="n">
                    支付订单
                  </th>
                  <th scope="col" className="n">
                    支付金额
                  </th>
                  <th scope="col" className="n">
                    退款金额
                  </th>
                  <th scope="col" className="n">
                    支付净额
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...days].reverse().map((row) => (
                  <tr key={row.day}>
                    <td>{row.day}</td>
                    <td className="n">{fmtN(row.orders)}</td>
                    <td className="n">{salesMoney(row.revenue)}</td>
                    <td className="n">{salesMoney(row.refund)}</td>
                    <td className="n">
                      {salesMoney(
                        row.revenue != null && row.refund != null
                          ? Math.round((row.revenue - row.refund) * 100) /
                              100
                          : null,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="btns" style={{ marginTop: 18 }}>
          <button
            type="button"
            className="btn pri"
            disabled={busy}
            onClick={onSync}
          >
            同步{PN.zsz}数据
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {title}
      <div className="panel sales-summary">
        <SalesPeriods sales={sales} />
      </div>
      {sales.error ? (
        <p className="sales-error" role="status">
          {sales.error}
        </p>
      ) : null}
      <div className="grid g2 sales-page-charts">
        <div className="panel">
          <div className="ph">
            <h3>近 30 天支付金额</h3>
          </div>
          <LegacyColumnChart
            rows={sales.trend.map((row) => ({
              x: row.day.slice(5),
              y: row.revenue,
            }))}
            unit="¥"
          />
        </div>
        <div className="panel">
          <div className="ph">
            <h3>近 30 天支付订单</h3>
          </div>
          <LegacyColumnChart
            rows={sales.trend.map((row) => ({
              x: row.day.slice(5),
              y: row.orders,
            }))}
          />
        </div>
      </div>
      <Section
        title="订单动态"
        note={`更新 ${salesUpdated(sales.ordersSyncedAt)}`}
      />
      <div className="panel sales-activity sales-activity-full">
        <SalesOrders sales={sales} limit={10} />
      </div>
      <Section title="每日销售" />
      <div className="panel">
        <div className="tw">
          <table aria-label="每日销售数据">
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col" className="n">
                  支付订单
                </th>
                <th scope="col" className="n">
                  支付金额
                </th>
                <th scope="col" className="n">
                  退款金额
                </th>
                <th scope="col" className="n">
                  支付净额
                </th>
              </tr>
            </thead>
            <tbody>
              {[...sales.trend].reverse().map((row) => (
                <tr key={row.day}>
                  <td>
                    {row.day}
                    {row.provisional ? <small>进行中</small> : null}
                  </td>
                  <td className="n">{fmtN(row.orders)}</td>
                  <td className="n">{salesMoney(row.revenue)}</td>
                  <td className="n">{salesMoney(row.refund)}</td>
                  <td className="n">
                    {salesMoney(
                      row.revenue != null && row.refund != null
                        ? Math.round((row.revenue - row.refund) * 100) / 100
                        : null,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export function OperationsConvertPage() {
  const [data, setData] = useState<LegacyPublishConvert | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await api.publishLegacyConvert());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runSync = async () => {
    setBusy(true);
    setError("");
    setNotice("正在同步站点数据…");
    try {
      const result = await api.publishSyncSite();
      await load();
      setNotice(
        `已同步 ${result.days} 天、${result.channels} 个渠道、${result.campaigns} 个按期漏斗。`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setNotice("");
    } finally {
      setBusy(false);
    }
  };

  const runSalesSync = async () => {
    setBusy(true);
    setError("");
    setNotice("正在同步小鹅通销售数据…");
    try {
      const result = await api.publishSyncSales();
      await load();
      setNotice(
        `已同步 ${result.days} 天历史、${result.orders} 个最近订单。${
          result.error ? `\n${result.error}` : ""
        }`,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setNotice("");
    } finally {
      setBusy(false);
    }
  };

  const PN = useMemo(() => {
    const names = { ...LEGACY_PLATFORM_NAMES };
    if (data?.siteOn && data.siteName) names.zsz = data.siteName;
    return names;
  }, [data?.siteName, data?.siteOn]);

  if (error)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            出错了：{error}
          </div>
        </div>
      </LegacyShadow>
    );

  if (!data)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ height: "60vh" }}>
            加载中…
          </div>
        </div>
      </LegacyShadow>
    );

  if (data.siteSalesOnly)
    return (
      <LegacyShadow>
        <div className="page">
          <SalesView
            data={data}
            PN={PN}
            onSync={() => void runSalesSync()}
            busy={busy}
          />
        </div>
      </LegacyShadow>
    );

  if (!data.siteOn)
    return (
      <LegacyShadow>
        <div className="page">
          <div
            className="panel"
            style={{
              padding: "18px 20px",
              lineHeight: 1.8,
              fontSize: 14,
              color: "var(--t2)",
            }}
          >
            <p style={{ margin: "0 0 10px" }}>
              有课程站、会员站或者自己的产品，就能在这里看到：哪一期、哪个平台带来了注册和付费，每期一条「播放 → 注册 → 会员 → 收入」的漏斗。
            </p>
            <p style={{ margin: 0 }}>
              接入方法：在网页「系统 → 知识站」里配 <code>site</code>
              ，站点提供两个只读接口，格式见{" "}
              <code>packages/publish/src/actions.ts</code>{" "}
              的 syncSite；想按期看转化，站点还要记下访客第一次带来的{" "}
              <code>utm_campaign</code>。
            </p>
            {data.learn ? (
              <p style={{ margin: "12px 0 0" }}>
                作者自己的站点怎么接、每期转化怎么看，会在会员直播课里完整讲一遍：
                <a
                  href={data.learn}
                  target="_blank"
                  rel="noopener"
                  style={{
                    color: "var(--accent)",
                    fontWeight: 600,
                  }}
                >
                  去知识站看看 ›
                </a>
              </p>
            ) : null}
          </div>
        </div>
      </LegacyShadow>
    );

  const days = data.site.days;
  if (!days.length)
    return (
      <LegacyShadow>
        <div className="page">
          <div className="empty" style={{ minHeight: 0, padding: "8px 0" }}>
            还没同步{PN.zsz}数据。
          </div>
          <button
            type="button"
            className="btn pri"
            disabled={busy}
            onClick={() => void runSync()}
          >
            现在同步
          </button>
          {notice ? <div className="empty">{notice}</div> : null}
          {error ? <div className="error-box">{error}</div> : null}
        </div>
      </LegacyShadow>
    );

  const l7 = days.slice(-7);
  const p7 = days.slice(-14, -7);
  const channels = data.site.channels;
  const totalReg = sum(channels, "reg") || 1;
  const maxRevenue = Math.max(
    ...channels.map((channel) => channel.revenue ?? 0),
    1,
  );
  const campaignRows = data.site.campaigns.map((campaign) => ({
    campaign,
    episode: data.episodes.find(
      (episode) => episode.campaign === campaign.campaign,
    ),
  }));
  const maxCampaignViews = Math.max(
    ...campaignRows.map((row) => row.episode?.views ?? 0),
    1,
  );

  return (
    <LegacyShadow>
      <div className="page">
        {notice ? (
          <div
            className="empty"
            style={{ minHeight: 0, padding: "8px 0" }}
          >
            {notice}
          </div>
        ) : null}
        {error ? <div className="error-box">{error}</div> : null}
        <div className="grid g4">
          <Tile label="近 7 天 · 新注册" value={fmt(sum(l7, "reg"))}>
            <Delta current={sum(l7, "reg")} previous={sum(p7, "reg")} />
          </Tile>
          <Tile label="近 7 天 · 新会员" value={fmt(sum(l7, "vip"))}>
            <Delta current={sum(l7, "vip")} previous={sum(p7, "vip")} />
          </Tile>
          <Tile label="近 7 天 · 订单" value={fmt(sum(l7, "orders"))}>
            <Delta
              current={sum(l7, "orders")}
              previous={sum(p7, "orders")}
            />
          </Tile>
          <Tile
            label="近 7 天 · 收入"
            value={`¥${fmt(sum(l7, "revenue"))}`}
          >
            <Delta
              current={sum(l7, "revenue")}
              previous={sum(p7, "revenue")}
            />
          </Tile>
        </div>

        <div className="grid g2" style={{ marginTop: "var(--gap)" }}>
          <div className="panel">
            <div className="ph">
              <h3>每日新注册</h3>
              <span className="note">
                近 {days.length} 天共 {fmt(sum(days, "reg"))} 人
              </span>
            </div>
            <LegacyColumnChart
              rows={days.map((row) => ({
                x: row.day.slice(5),
                y: row.reg ?? 0,
              }))}
            />
          </div>
          <div className="panel">
            <div className="ph">
              <h3>每日收入</h3>
              <span className="note">
                近 {days.length} 天共 ¥{fmt(sum(days, "revenue"))}，
                {fmt(sum(days, "orders"))} 笔
              </span>
            </div>
            <LegacyColumnChart
              rows={days.map((row) => ({
                x: row.day.slice(5),
                y: row.revenue ?? 0,
              }))}
              unit="¥"
            />
          </div>
        </div>

        <Section title="渠道" note="累计，按注册时自己填的来源" />
        <div className="panel">
          <div className="tw">
            {channels.length ? (
              <table>
                <thead>
                  <tr>
                    <th>渠道</th>
                    <th className="n">注册</th>
                    <th className="n">占比</th>
                    <th className="n">会员</th>
                    <th className="n">转会员</th>
                    <th className="n">订单</th>
                    <th className="n">收入</th>
                    <th className="n">每注册收入</th>
                  </tr>
                </thead>
                <tbody>
                  {channels.map((channel) => (
                    <tr key={channel.source}>
                      <td>{channel.label || channel.source}</td>
                      <td className="n">{fmtN(channel.reg)}</td>
                      <td className="n">
                        {pct(channel.reg ?? 0, totalReg)}
                      </td>
                      <td className="n">{fmtN(channel.vip)}</td>
                      <td className="n">
                        {channel.reg
                          ? pct(channel.vip ?? 0, channel.reg, 1)
                          : "–"}
                      </td>
                      <td className="n">{fmtN(channel.orders)}</td>
                      <td className="n">
                        <b>¥{fmtN(channel.revenue)}</b>
                        <span className="cellbar">
                          <i
                            style={{
                              width: `${(((channel.revenue ?? 0) / maxRevenue) * 100).toFixed(0)}%`,
                            }}
                          />
                        </span>
                      </td>
                      <td className="n">
                        {channel.reg
                          ? `¥${((channel.revenue ?? 0) / channel.reg).toFixed(1)}`
                          : "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="empty">还没有渠道数据</div>
            )}
          </div>
        </div>

        <Section
          title="每期转化漏斗"
          note="播放 → 注册 → 会员 → 收入，按访客第一次点进来的链接归到期"
        />
        <div className="panel">
          {data.site.campaignsOn && data.site.campaigns.length ? (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>期</th>
                    <th className="n">播放</th>
                    <th className="n">注册</th>
                    <th className="n">每万播放注册</th>
                    <th className="n">会员</th>
                    <th className="n">注册→会员</th>
                    <th className="n">收入</th>
                    <th className="n">每千播放收入</th>
                  </tr>
                </thead>
                <tbody>
                  {campaignRows.map(({ campaign, episode }) => {
                    const views = episode?.views ?? 0;
                    const bar = (value: number, maximum: number) => (
                      <span className="fnl">
                        <i
                          style={{
                            width: `${Math.max(2, (value / maximum) * 100).toFixed(1)}%`,
                            background: "var(--accent)",
                          }}
                        />
                      </span>
                    );
                    return (
                      <tr key={campaign.campaign}>
                        <td>
                          {episode ? (
                            <a
                              href={`#/publishing?view=${encodeURIComponent(`#/ep/${episode.id}`)}`}
                              title={episode.name}
                            >
                              <span className="epc">
                                {episode.covers.length ? (
                                  <img
                                    src={`/api/publish/episodes/${encodeURIComponent(episode.id)}/cover?k=${
                                      episode.covers.includes("4x3")
                                        ? "4x3"
                                        : (episode.covers[0] ?? "")
                                    }&v=${encodeURIComponent(episode.coverVer)}`}
                                    alt=""
                                  />
                                ) : (
                                  <i />
                                )}
                                <span>
                                  <b>{episode.nick}</b>
                                  <small>
                                    第 {episode.episode} 期 ·{" "}
                                    {when(
                                      episode.schedule || episode.createdAt,
                                    ).split(" ")[0]}
                                  </small>
                                </span>
                              </span>
                            </a>
                          ) : (
                            campaign.campaign
                          )}
                          <div
                            style={{
                              fontSize: 11.5,
                              color: "var(--t3)",
                            }}
                          >
                            来自 {campaign.sources || "–"}
                          </div>
                        </td>
                        <td className="n">
                          {views ? fmt(views) : "–"}
                          {bar(views, maxCampaignViews)}
                        </td>
                        <td className="n">
                          <b>{fmtN(campaign.reg)}</b>
                        </td>
                        <td className="n">
                          {views
                            ? (((campaign.reg ?? 0) / views) * 1e4).toFixed(1)
                            : "–"}
                        </td>
                        <td className="n">{fmtN(campaign.vip)}</td>
                        <td className="n">
                          {campaign.reg
                            ? pct(campaign.vip ?? 0, campaign.reg, 1)
                            : "–"}
                        </td>
                        <td className="n">
                          <b>¥{fmtN(campaign.revenue)}</b>
                        </td>
                        <td className="n">
                          {views
                            ? `¥${(((campaign.revenue ?? 0) / views) * 1e3).toFixed(1)}`
                            : "–"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p
              style={{
                margin: 0,
                color: "var(--t2)",
                fontSize: 13.5,
                lineHeight: 1.7,
              }}
            >
              {data.site.campaignsOn
                ? "已经开始按期记录，还没有人通过视频里的链接注册。"
                : `现在只能看到哪个渠道带来注册和收入，看不到是哪一期带来的。让${PN.zsz}记下访客第一次带来的 `}
              {data.site.campaignsOn ? null : (
                <>
                  <code>utm_campaign</code>
                  ，并在 dashboardApi 里返回 <code>campaignStats</code>
                  ，这里就会出现每期的转化漏斗（见 README「接入你自己的站点」）。
                </>
              )}
            </p>
          )}
        </div>

        <div className="btns" style={{ marginTop: 18 }}>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void runSync()}
          >
            现在同步{PN.zsz}数据
          </button>
        </div>
      </div>
    </LegacyShadow>
  );
}
