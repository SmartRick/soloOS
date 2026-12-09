import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataXArchiveRepository, openDatabase, type DB } from "@maitian/db";
import { DataXBudgetError, DataXClient, DataXApiError } from "../src/index.js";

const tempDirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-datax-"));
  tempDirs.push(dir);
  const db: DB = openDatabase(":memory:");
  const archive = new DataXArchiveRepository(db);
  return { dir, db, archive };
}

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    code: "ok",
    request_id: "req_test_1",
    data: { items: [{ id: "1", text: "hello" }] },
    page: { next_cursor: null, has_more: false, returned: 1 },
    warnings: [],
    meta: {
      capability: "douyin.users.search",
      billing: { amount: "0.002", currency: "USD", balance_after: "9.998" },
    },
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("DataXClient native REST wrapper", () => {
  it("calls the REST path, archives the response and records spend", async () => {
    const { dir, archive, db } = setup();
    let calledUrl = "";
    const client = new DataXClient({
      apiKey: "test-key",
      baseUrl: "https://api.dataxapi.com",
      dataDir: dir,
      archive,
      dailyBudgetUsd: 2,
      fetchImpl: (async (input: string | URL | Request) => {
        calledUrl = String(input);
        return new Response(JSON.stringify(envelope()), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });

    const result = await client.call("douyin.users.search", { query: "写作", view: "standard" });
    expect(result.code).toBe("ok");
    expect(calledUrl).toContain("/v1/douyin/users/search");
    expect(calledUrl).toContain("query=");

    const calls = archive.listCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.capability).toBe("douyin.users.search");
    expect(calls[0]?.status).toBe("ok");
    expect(calls[0]?.amountUsd).toBe(0.002);
    expect(calls[0]?.responsePath).toBeTruthy();
    expect(fs.existsSync(path.join(dir, calls[0]?.responsePath ?? ""))).toBe(true);
    expect(archive.spendToday()).toBeCloseTo(0.002, 6);
    db.close();
  });

  it("uses the local cache for the same params", async () => {
    const { dir, archive, db } = setup();
    let count = 0;
    const client = new DataXClient({
      apiKey: "test-key",
      dataDir: dir,
      archive,
      fetchImpl: (async () => {
        count += 1;
        return new Response(JSON.stringify(envelope()), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });

    await client.call("douyin.users.search", { query: "写作" }, { cacheTtlMs: 60_000 });
    await client.call("douyin.users.search", { query: "写作" }, { cacheTtlMs: 60_000 });
    expect(count).toBe(1);
    db.close();
  });

  it("refuses a call that could exceed the daily budget", async () => {
    const { dir, archive, db } = setup();
    let called = false;
    const client = new DataXClient({
      apiKey: "test-key",
      dataDir: dir,
      archive,
      dailyBudgetUsd: 0.001,
      fetchImpl: (async () => {
        called = true;
        return new Response(JSON.stringify(envelope()), { status: 200 });
      }) as typeof fetch,
    });

    await expect(client.call("douyin.users.search", { query: "写作" }, { maxPrice: "0.01" })).rejects.toBeInstanceOf(
      DataXBudgetError,
    );
    expect(called).toBe(false);
    db.close();
  });

  it("archives error envelopes and throws DataXApiError", async () => {
    const { dir, archive, db } = setup();
    const client = new DataXClient({
      apiKey: "test-key",
      dataDir: dir,
      archive,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            code: "not_found",
            message: "not found",
            charged: false,
          }),
          { status: 404, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    });

    await expect(client.call("douyin.users.get", { id: "missing" })).rejects.toBeInstanceOf(DataXApiError);
    const calls = archive.listCalls();
    expect(calls[0]?.status).toBe("error");
    expect(calls[0]?.code).toBe("not_found");
    db.close();
  });

  it("retries uncharged 503 responses and closes archive call on non-JSON", async () => {
    const { dir, archive, db } = setup();
    let attempts = 0;
    const client = new DataXClient({
      apiKey: "test-key",
      dataDir: dir,
      archive,
      minIntervalMs: 0,
      fetchImpl: (async () => {
        attempts += 1;
        if (attempts === 1) {
          return new Response(
            JSON.stringify({ code: "upstream_busy", message: "busy", charged: false }),
            { status: 503, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(JSON.stringify(envelope()), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const res = await client.call("douyin.users.search", { query: "重试" });
    expect(res.code).toBe("ok");
    expect(attempts).toBe(2);

    const badClient = new DataXClient({
      apiKey: "test-key",
      dataDir: dir,
      archive,
      minIntervalMs: 0,
      fetchImpl: (async () => new Response("<html>bad</html>", { status: 400 })) as typeof fetch,
    });
    await expect(badClient.call("douyin.users.get", { id: "x" })).rejects.toBeInstanceOf(
      DataXApiError,
    );
    const latest = archive.listCalls()[0];
    expect(latest?.status).toBe("error");
    expect(latest?.code).toBe("invalid_response");
    db.close();
  });
});
