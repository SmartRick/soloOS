import { expect, it } from "vitest";
import { PublishRepository, openDatabase } from "@maitian/db";
import {
  parseXiaoeLive,
  parseXiaoeOrders,
  parseXiaoeRefund,
  parseXiaoeTrend,
} from "../src/xiaoe.js";

it("parses xiaoe trend, live panel, orders and refund", () => {
  const end = "2026-11-27";
  const data: Record<string, unknown> = {};
  for (let index = 29; index >= 0; index--) {
    const date = new Date(
      Date.parse(end) - index * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    data[date] = {
      date,
      data: {
        order_count: 2,
        pay_money: 1996,
        refund_money: 0,
        pay_users: 2,
        uv: 30,
      },
    };
  }
  const trend = parseXiaoeTrend({ code: 0, data }, end);
  expect(trend).toHaveLength(30);
  expect(trend[0]).toMatchObject({
    orders: 2,
    revenue: 19.96,
    paidUsers: 2,
    visitors: 30,
  });

  expect(
    parseXiaoeLive(
      {
        code: 0,
        data: {
          today_data: {
            order_count: 3,
            realIncome: 2994,
            pay_count: 3,
            uv: 50,
          },
        },
      },
      "2026-11-28",
    ),
  ).toMatchObject({
    day: "2026-11-28",
    orders: 3,
    revenue: 29.94,
    paidUsers: 3,
    visitors: 50,
  });

  const orders = parseXiaoeOrders({
    code: 0,
    data: {
      order_list: [
        {
          order_id: "order-1",
          actual_fee: 998,
          order_state: 1,
          pay_state: 1,
          create_at: "2026-11-28 10:00:00",
          goods_list: [
            {
              goods_name: "课程",
              aftersale_show_state: 0,
            },
          ],
        },
      ],
    },
  });
  expect(orders[0]).toMatchObject({
    id: "order-1",
    title: "课程",
    amount: 9.98,
    kind: "paid",
  });

  expect(
    parseXiaoeRefund(
      {
        code: 0,
        data: {
          result: {
            dimension: [[{ field_id: "date", value: "2026-11-28" }]],
            metric: [[{ field_id: "refund", value: "12.34" }]],
          },
        },
      },
      "2026-11-28",
      "date",
      "refund",
    ),
  ).toBe(12.34);
});

it("stores xiaoe days, live panel and recent orders", () => {
  const db = openDatabase(":memory:");
  const repo = new PublishRepository(db);
  repo.saveXiaoeDays(
    [
      {
        day: "2026-11-27",
        orders: 2,
        revenue: 19.96,
        refund: 0,
        paidUsers: 2,
        visitors: 30,
      },
    ],
    "测试店铺",
  );
  repo.saveXiaoeLive(
    {
      day: "2026-11-28",
      orders: 3,
      revenue: 29.94,
      refund: null,
      paidUsers: 3,
      visitors: 50,
    },
    [
      {
        id: "order-1",
        title: "课程",
        amount: 9.98,
        status: "已支付",
        time: "2026-11-28 10:00:00",
        kind: "paid",
      },
    ],
    "测试店铺",
  );
  const days = repo.siteDaily(2);
  expect(days.at(-1)).toMatchObject({
    day: "2026-11-28",
    orders: 3,
    revenue: 29.94,
    paidUsers: 3,
    visitors: 50,
  });
  expect(repo.siteOrders(10)[0]).toMatchObject({
    id: "order-1",
    amount: 9.98,
    status: "已支付",
  });
  expect(repo.getMeta("siteShopName")).toBe("测试店铺");
  expect(repo.acquireSiteLock("owner", Date.now() + 60000)).toBe(
    true,
  );
  expect(repo.acquireSiteLock("other", Date.now() + 60000)).toBe(
    false,
  );
  expect(repo.siteLockOwned("owner")).toBe(true);
  repo.releaseSiteLock("owner");
  expect(repo.siteLockOwned("owner")).toBe(false);
  expect(repo.acquireSiteLock("other", Date.now() + 60000)).toBe(
    true,
  );
  repo.releaseSiteLock("other");
  db.close();
});
