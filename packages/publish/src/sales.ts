const DAY = 86400000;

function chinaDay(value: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * DAY)
    .toISOString()
    .slice(0, 10);
}

function timestamp(value: unknown): string | null {
  return value && Number.isFinite(Date.parse(String(value)))
    ? new Date(String(value)).toISOString()
    : null;
}

function count(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : null;
}

function cents(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    Number.isSafeInteger(Math.round(value * 100))
    ? Math.round(value * 100)
    : null;
}

export interface SalesDayInput {
  day: string;
  orders: number | null;
  revenue: number | null;
  refund: number | null;
}

export interface SalesOrderInput {
  id: string;
  title: string;
  amount: number | null;
  status: string;
  time: string | null;
  kind: string | null;
}

export interface SalesPeriod {
  days: number;
  complete: boolean;
  orders: number | null;
  revenue: number | null;
  refund: number | null;
  net: number | null;
}

export interface SalesSummary {
  today: string;
  syncedAt: string | null;
  error: string;
  periods: { today: SalesPeriod; week: SalesPeriod; month: SalesPeriod };
  trend: Array<{
    day: string;
    orders: number | null;
    revenue: number | null;
    refund: number | null;
    provisional: boolean;
  }>;
  recentOrders: Array<{
    id: string;
    title: string;
    amount: number | null;
    status: string;
    time: string | null;
    kind: string | null;
  }>;
  ordersSyncedAt: string | null;
  ordersError: string;
}

export function buildSalesSummary({
  days = [],
  orders = [],
  now = Date.now(),
  syncedAt,
  ordersSyncedAt,
  error = "",
  ordersError = "",
}: {
  days?: SalesDayInput[];
  orders?: SalesOrderInput[];
  now?: number;
  syncedAt?: string | null;
  ordersSyncedAt?: string | null;
  error?: string;
  ordersError?: string;
} = {}): SalesSummary {
  const today = chinaDay(now);
  const start = shiftDay(today, -29);
  const synced = timestamp(syncedAt);
  const freshToday = Boolean(synced && chinaDay(Date.parse(synced)) === today);
  const trend = days
    .filter((day) => day.day >= start && day.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((day) => {
      const valid = day.day !== today || freshToday;
      return {
        day: day.day,
        orders: valid ? count(day.orders) : null,
        revenue:
          valid && cents(day.revenue) != null
            ? cents(day.revenue)! / 100
            : null,
        refund:
          valid && cents(day.refund) != null
            ? cents(day.refund)! / 100
            : null,
        provisional: day.day === today,
      };
    });
  const byDay = new Map(trend.map((day) => [day.day, day]));
  const period = (n: number): SalesPeriod => {
    const rows = Array.from({ length: n }, (_, i) =>
      byDay.get(shiftDay(today, -i)),
    );
    const total = (key: "orders" | "revenue" | "refund", money = false) => {
      const values = rows.map((row) =>
        row && (money ? cents(row[key]) : count(row[key])),
      );
      if (values.some((value) => value == null)) return null;
      const sum = values.reduce((a, b) => a! + b!, 0);
      return Number.isSafeInteger(sum) ? sum! / (money ? 100 : 1) : null;
    };
    const orderCount = total("orders");
    const revenue = total("revenue", true);
    const refund = total("refund", true);
    return {
      days: n,
      complete:
        orderCount != null && revenue != null && refund != null,
      orders: orderCount,
      revenue,
      refund,
      net:
        revenue != null && refund != null
          ? (Math.round(revenue * 100) - Math.round(refund * 100)) / 100
          : null,
    };
  };
  return {
    today,
    syncedAt: synced,
    error: String(error || ""),
    periods: {
      today: period(1),
      week: period(7),
      month: period(30),
    },
    trend,
    recentOrders: [...orders]
      .sort(
        (a, b) =>
          String(b.time).localeCompare(String(a.time)) ||
          String(b.id).localeCompare(String(a.id)),
      )
      .slice(0, 10)
      .map(({ id, title, amount, status, time, kind }) => ({
        id,
        title,
        amount: cents(amount) != null ? cents(amount)! / 100 : null,
        status,
        time,
        kind,
      })),
    ordersSyncedAt: timestamp(ordersSyncedAt),
    ordersError: String(ordersError || ""),
  };
}
