/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PublishSettings } from "./config.js";
import { PublishDriver } from "./driver.js";

const DAY = 86400000;
const chinaDay = (time: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(time);
const validDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const integer = (value: unknown, label: string): number => {
  if (
    (typeof value !== "number" &&
      !(typeof value === "string" && /^\d+$/.test(value))) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 0
  )
    throw new Error(`小鹅通${label}格式异常，保留上次数据`);
  return Number(value);
};

export interface XiaoeSite {
  admin: string;
  shopName: string;
  salesOnly: true;
  refundQuery?: any;
}

function xiaoeSite(settings: PublishSettings): XiaoeSite | null {
  const site = settings.site;
  if (!site || site.enabled === false) return null;
  if (site.salesOnly !== true && site.provider !== "xiaoe")
    return null;
  const base = String(site.base ?? "").replace(/\/$/, "");
  return {
    admin: base + String(site.adminPath ?? "/t/merchant/index"),
    shopName: String(site.shopName ?? ""),
    salesOnly: true,
    refundQuery: site.refundQuery,
  };
}

export function parseXiaoeTrend(payload: any, endDay: string) {
  if (
    !validDay(endDay) ||
    !payload ||
    payload.code !== 0 ||
    !payload.data ||
    Array.isArray(payload.data)
  )
    throw new Error(
      "小鹅通统计未读取成功，请检查专用 Chrome 登录",
    );
  const entries = Object.entries(payload.data).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (
    entries.length !== 30 ||
    entries.at(-1)?.[0] !== endDay
  )
    throw new Error("小鹅通统计日期不完整，保留上次数据");
  return entries.map(([day, row], index) => {
    if (
      !validDay(day) ||
      (row as any)?.date !== day ||
      (index &&
        Date.parse(day) -
          Date.parse(entries[index - 1]![0] as string) !==
          DAY)
    )
      throw new Error("小鹅通统计日期异常，保留上次数据");
    const data = (row as any).data;
    return {
      day,
      orders: integer(data?.order_count, "支付订单数"),
      revenue: integer(data?.pay_money, "支付金额") / 100,
      refund: integer(data?.refund_money, "成功退款金额") / 100,
      paidUsers: integer(data?.pay_users, "支付人数"),
      visitors: integer(data?.uv, "访客数"),
    };
  });
}

export function parseXiaoeRefund(
  payload: any,
  day: string,
  dateField: string,
  amountField: string,
) {
  const result = payload?.data?.result;
  if (
    !validDay(day) ||
    payload?.code !== 0 ||
    !Array.isArray(result?.dimension) ||
    !Array.isArray(result?.metric) ||
    result.dimension.length !== result.metric.length
  )
    throw new Error("今日退款数据格式异常");
  const index = result.dimension.findIndex((row: any[]) =>
    row.some(
      (dimension) =>
        dimension.field_id === dateField &&
        dimension.value === day,
    ),
  );
  const value = result.metric[index]?.find(
    (metric: any) => metric.field_id === amountField,
  )?.value;
  if (
    typeof value !== "string" ||
    !/^\d+(?:\.\d{1,2})?$/.test(value) ||
    !Number.isSafeInteger(Math.round(Number(value) * 100))
  )
    throw new Error("今日退款数据未返回，保留未知值");
  return Math.round(Number(value) * 100) / 100;
}

const STATUS: Record<string, string> = {
  paid: "已支付",
  pending: "待支付",
  closed: "已关闭",
  refunded: "已退款",
  refunding: "退款中",
  partial_refund: "部分退款",
};

const text = (value: unknown, max: number): string => {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    throw new Error("小鹅通订单字段异常，保留上次数据");
  return value.trim();
};
const money = (value: unknown): number => {
  const cents = Math.round(Number(value) * 100);
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    !Number.isSafeInteger(cents) ||
    Math.abs(value * 100 - cents) > 1e-7
  )
    throw new Error("小鹅通金额格式异常，保留上次数据");
  return cents / 100;
};

export function parseXiaoeOrders(payload: any) {
  const list = payload?.data?.order_list;
  if (
    payload?.code !== 0 ||
    !Array.isArray(list) ||
    list.length > 10
  )
    throw new Error("小鹅通订单列表未读取成功");
  const byId = new Map<string, any>();
  for (const order of list) {
    if (
      !Array.isArray(order?.goods_list) ||
      !order.goods_list.length ||
      order.goods_list.length > 100
    )
      throw new Error("小鹅通订单商品格式异常");
    const state = integer(order.order_state, "订单状态");
    const pay = integer(order.pay_state, "支付状态");
    if (state > 5 || pay > 2)
      throw new Error("小鹅通订单出现未知状态");
    const states = order.goods_list.map((goods: any) =>
      integer(goods.aftersale_show_state, "售后状态"),
    );
    if (states.some((state: number) => state > 3))
      throw new Error("小鹅通订单出现未知售后状态");
    const kind = states.every((state: number) => state === 3)
      ? "refunded"
      : states.includes(1)
        ? "refunding"
        : states.some((state: number) => state === 2 || state === 3)
          ? "partial_refund"
          : state === 5
            ? "closed"
            : pay === 1
              ? "paid"
              : "pending";
    const id = text(order.order_id, 160);
    const row = {
      id,
      title: [
        ...new Set(
          order.goods_list.map((goods: any) =>
            text(goods.goods_name, 500),
          ),
        ),
      ].join("、"),
      amount: integer(order.actual_fee, "订单金额") / 100,
      status: STATUS[kind]!,
      time: order.create_at,
      kind,
    };
    const previous = byId.get(id);
    if (
      previous &&
      JSON.stringify(previous) !== JSON.stringify(row)
    )
      throw new Error(
        "小鹅通重复订单内容不一致，保留上次数据",
      );
    byId.set(id, row);
  }
  return [...byId.values()];
}

export function parseXiaoeLive(payload: any, today: string) {
  const data = payload?.data?.today_data;
  if (payload?.code !== 0 || !data || !validDay(today))
    throw new Error("小鹅通当天数据未读取成功");
  return {
    day: today,
    orders: integer(data.order_count, "支付订单数"),
    revenue: integer(data.realIncome, "支付金额") / 100,
    refund: null as number | null,
    paidUsers: integer(data.pay_count, "支付人数"),
    visitors: integer(data.uv, "访客数"),
  };
}

async function readXiaoe(
  driver: PublishDriver,
  site: XiaoeSite,
  expression: string,
) {
  if (
    new URL(site.admin).origin !==
      "https://admin.xiaoe-tech.com" ||
    !site.shopName
  )
    throw new Error("请配置小鹅通后台地址和店铺名称");
  return driver.withTab(
    site.admin,
    (tab) =>
      driver.evaluate(
        tab,
        `(async()=>{
    if (location.origin !== 'https://admin.xiaoe-tech.com' || /login|chooseShop/i.test(location.href))
      throw new Error(${JSON.stringify(`请在麦田专用 Chrome 登录并选择${site.shopName}店铺`)});
    const read = async (path, body) => {
      const r = await fetch(path, {method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
      if (!r.ok) throw new Error('小鹅通请求失败，请检查专用 Chrome 登录');
      const j = await r.json().catch(()=>{throw new Error('小鹅通未返回有效统计数据，请检查专用 Chrome 登录');});
      if (j?.code !== 0) throw new Error('小鹅通接口未返回成功，保留上次数据');
      return j;
    };
    const identity = await read('/xe.merchant-serve.shop_info.get/1.0.0');
    if (identity.data?.shop_name !== ${JSON.stringify(site.shopName)}) throw new Error('麦田专用 Chrome 的当前店铺不匹配，原数据未改动');
    ${expression}
  })()`,
      ),
    { wait: 8000 },
  );
}

export async function fetchXiaoe(
  driver: PublishDriver,
  settings: PublishSettings,
) {
  const site = xiaoeSite(settings);
  if (!site) throw new Error("小鹅通站点未启用");
  const endDay = chinaDay(Date.now() - DAY);
  const payload = await readXiaoe(
    driver,
    site,
    `return read('/data_analysis/get_core_day_trend', {date:${JSON.stringify(endDay)}});`,
  );
  return parseXiaoeTrend(payload, endDay);
}

export async function fetchXiaoeSnapshot(
  driver: PublishDriver,
  settings: PublishSettings,
  { history = true } = {},
) {
  const site = xiaoeSite(settings);
  if (!site) throw new Error("小鹅通站点未启用");
  const today = chinaDay(Date.now());
  const yesterday = chinaDay(Date.now() - DAY);
  const start = chinaDay(Date.now() - 29 * DAY);
  const refundQuery = structuredClone(site.refundQuery);
  const dateField =
    refundQuery?.condition_data?.dimension?.[0]?.field_id;
  const amountField = refundQuery?.condition_data?.metric?.find(
    (metric: any) => metric.customizeName === "退款金额",
  )?.field_id;
  const dateFilter = refundQuery?.condition_data?.filters?.find(
    (filter: any) =>
      filter.field_id === dateField &&
      filter.filter_operation === "between",
  );
  const hasRefundReport =
    /^pi_[a-zA-Z0-9_]+$/.test(refundQuery?.page_id ?? "") &&
    dateField &&
    amountField &&
    dateFilter;
  if (hasRefundReport)
    dateFilter.filter_value = [today, today];
  const orderQuery = {
    order_search: "third_order_id",
    order_search_value: "",
    goods_name: "",
    goods_type: ["-1"],
    order_type: [-1],
    order_state: -1,
    marketing_play: [-1],
    channel_source: -1,
    after_sale_show_state: -1,
    ship_way_choose_type: -1,
    is_invoice_apply: -1,
    pay_type: -1,
    use_collection: -1,
    order_tag_type: [-1],
    check_state: -1,
    order_time_start: `${start} 00:00:00`,
    order_time_end: `${today} 23:59:59`,
    order_time: "created_at",
    minimum_amount: 0,
    maximum_amount: 9999999900,
    page_index: 1,
    page_size: 10,
    is_search_total: 1,
  };
  const payload = await readXiaoe(
    driver,
    site,
    `
    const live = await read('/data_analysis/get_overview_data');
    const trend = ${
      history
        ? `await read('/data_analysis/get_core_day_trend',{date:${JSON.stringify(yesterday)}})`
        : "null"
    };
    let refund = null, refundError = '', orders = null, ordersError = '';
    try { ${
      hasRefundReport
        ? `refund = await read(${JSON.stringify(`/xe.data.bi_data.data_query/detail/shop_view/${refundQuery.page_id}`)},${JSON.stringify(refundQuery)});`
        : ""
    } } catch { refundError = '今日退款暂未同步'; }
    try {
      const raw = await read('/xe.ecommerce-admin.ecommerce_b/ecommerce_b/xe.transaction.ocs.order_list/1.0.0',${JSON.stringify(orderQuery)});
      if (!Array.isArray(raw.data?.order_list) || raw.data.order_list.length > 10) throw new Error('订单格式异常');
      orders = {code:0,data:{order_list:raw.data.order_list.map(o=>({order_id:o.order_id,actual_fee:o.actual_fee,order_state:o.order_state,pay_state:o.pay_state,create_at:o.create_at,
        pay_state_time:o.pay_state_time,order_state_time:o.order_state_time,goods_list:o.goods_list?.map(g=>({goods_name:g.goods_name,aftersale_show_state:g.aftersale_show_state}))}))}};
    } catch { ordersError = '最近订单暂未同步'; }
    return {live,trend,refund,refundError,orders,ordersError};
  `,
  );
  if (chinaDay(Date.now()) !== today)
    throw new Error("同步跨过午夜，请重新同步");
  const row = parseXiaoeLive(payload.live, today);
  let error = payload.refundError;
  let ordersError = payload.ordersError;
  let orders = null;
  try {
    row.refund = parseXiaoeRefund(
      payload.refund,
      today,
      dateField,
      amountField,
    );
  } catch {
    error = "今日退款暂未同步";
  }
  if (payload.orders) {
    try {
      orders = parseXiaoeOrders(payload.orders);
    } catch {
      ordersError =
        "最近订单格式异常，已保留上次数据";
    }
  }
  return {
    days: payload.trend
      ? parseXiaoeTrend(payload.trend, yesterday)
      : null,
    today: row,
    orders,
    error,
    ordersError,
  };
}
