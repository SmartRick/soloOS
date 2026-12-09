import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublishRepository, openDatabase } from "@maitian/db";
import {
  ArchiveNotesError,
  InvalidScheduleError,
  PublishArchiveNotesService,
  PublishConfigService,
  PublishLockError,
  PublishScheduleRuntime,
  ScheduleConflictError,
  acquirePublishLock,
  eveningCheckDue,
  kuaishouMetricsFromCards,
  latestDailyDay,
  linkCheckDue,
  nextSlot,
  normalizeSchedules,
  publicBoardUrl,
  readKuaishouFans,
  readKuaishouVideoCards,
  readZhihuFollowers,
  readZhihuStatisticCards,
  releasePublishLock,
  renewPublishLock,
  tunnelBoardUrl,
  webListenPlan,
  zhihuMetricsFromCards,
  zhihuPinId,
} from "../src/index.js";
import { DOUYIN_CARD } from "../src/account-collectors.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("upstream platform collectors (kuaishou, zhihu, douyin)", () => {
  it("exports unified DOUYIN_CARD root selector", () => {
    expect(DOUYIN_CARD).toBe("[class*=video-card-]");
  });

  it("reads kuaishou video cards with Vue info and cover fallback id", () => {
    const doc = {
      querySelectorAll: (sel: string) => {
        if (sel !== ".video-item") return [];
        return [
          {
            __vue__: {
              videoInfo: {
                workId: "3xabc123",
                playCount: 1500.4,
                likeCount: 0,
                commentCount: 12,
              },
            },
            querySelector: () => null,
          },
          {
            __vue__: { $props: { videoInfo: { playCount: 88 } } },
            querySelector: () => ({
              getAttribute: () =>
                "https://cdn.example/img?clientCacheKey=3xfallback99_cccev2.jpg&x=1",
            }),
          },
        ];
      },
    };
    const cards = readKuaishouVideoCards(doc);
    expect(cards).toEqual([
      { workId: "3xabc123", playCount: 1500, likeCount: 0, commentCount: 12 },
      { workId: "3xfallback99", playCount: 88, likeCount: null, commentCount: null },
    ]);
    expect(kuaishouMetricsFromCards(cards, "3xabc123")).toEqual({
      views: 1500,
      likes: 0,
      comments: 12,
    });
    expect(kuaishouMetricsFromCards(cards, "missing")).toBeNull();
  });

  it("prefers kuaishou personalInfo.fansCnt over coreUserInfo.fansNum and keeps 0", () => {
    const doc = {
      querySelectorAll: () => [
        { __vue__: { _props: { userInfo: { coreUserInfo: { fansNum: 99 } } } } },
        { __vue__: { $data: { personalInfo: { fansCnt: 0 } } } },
      ],
    };
    expect(readKuaishouFans(doc)).toBe(0);
    const fallbackDoc = {
      querySelectorAll: () => [
        { __vue__: { _props: { userInfo: { coreUserInfo: { fansNum: 420 } } } } },
      ],
    };
    expect(readKuaishouFans(fallbackDoc)).toBe(420);
  });

  it("parses zhihu pin id, statistic cards, and followers with history", () => {
    expect(zhihuPinId("https://www.zhihu.com/pin/192837465")).toBe("192837465");
    expect(zhihuPinId("https://www.zhihu.com/zvideo/12345")).toBe("");

    const metricDoc = {
      querySelectorAll: (sel: string) => {
        if (sel !== ".StatisticCard") return [];
        const card = (title: string, number: unknown) => ({
          __reactFiber1: { memoizedProps: { title, number } },
        });
        return [
          card("播放总量", 3210),
          card("赞同总数", 0),
          card("喜欢总量", 14),
          card("关注者转化", 7),
          card("播放总量", 9999), // duplicate ignored
        ];
      },
    };
    const cards = readZhihuStatisticCards(metricDoc);
    expect(zhihuMetricsFromCards(cards)).toEqual({
      views: 3210,
      likes: 0,
      comments: null,
      favorites: null,
      shares: null,
      extra: { 喜欢总量: 14 },
    });
    expect(zhihuMetricsFromCards([{ title: "关注者转化", number: 7 }])).toBeNull();

    const siblingNum = { memoizedProps: { num: 0 }, sibling: null };
    const siblingTitle = { memoizedProps: { title: "关注者总数" }, sibling: siblingNum };
    const parent = { child: siblingTitle, return: null };
    const leaf = { return: parent };
    const followerDoc = {
      querySelectorAll: (sel: string) => {
        if (sel === "*") return [{ __reactFiber1: leaf }];
        if (sel === ".AnalyticsChart") {
          return [
            {
              __reactFiber2: {
                memoizedProps: {
                  data: [
                    { date: "2026-12-01", totalFollow: 10, postFollow: 2, cancelFollow: 1 },
                    { date: "2026-12-01", totalFollow: 99, postFollow: 5, cancelFollow: 0 },
                    { date: "2026-12-02", totalFollow: 12, postFollow: 3, cancelFollow: 1 },
                  ],
                },
                return: null,
              },
            },
          ];
        }
        return [];
      },
    };
    expect(readZhihuFollowers(followerDoc)).toEqual({
      total: 0,
      history: [
        { day: "2026-12-01", total: 10, gain: 2, loss: 1 },
        { day: "2026-12-02", total: 12, gain: 3, loss: 1 },
      ],
    });
  });
});

describe("upstream security baselines (PR #83)", () => {
  it("sanitizes tunnel/board URLs and computes loopback listen plan", () => {
    expect(
      publicBoardUrl("https://user:pass@mt.example.com/board/?key=secret&a=1#frag"),
    ).toBe("https://mt.example.com/board?a=1");
    expect(publicBoardUrl("javascript:alert(1)")).toBe("");
    expect(tunnelBoardUrl({ url: "https://mt.example.com/?key=abc" })).toBe(
      "https://mt.example.com",
    );
    expect(webListenPlan({ host: "" })).toEqual({
      host: "127.0.0.1",
      loopback6: true,
      open: false,
    });
    expect(webListenPlan({ host: "0.0.0.0" })).toEqual({
      host: "0.0.0.0",
      loopback6: false,
      open: true,
    });
  });

  it("enforces exclusive publish lease lock and prevents stale release", () => {
    const db = openDatabase(":memory:");
    const repo = new PublishRepository(db);
    const now = 1_765_000_000_000;
    const a = acquirePublishLock(repo, "ep-1", {
      owner: "owner-a",
      pid: process.pid,
      now,
      ttl: 10_000,
    });
    expect(a.owner).toBe("owner-a");
    expect(() =>
      acquirePublishLock(repo, "ep-1", {
        owner: "owner-b",
        pid: process.pid,
        now: now + 1000,
      }),
    ).toThrow(PublishLockError);

    // Expired lock can be taken over by owner-b
    acquirePublishLock(repo, "ep-1", {
      owner: "owner-b",
      pid: process.pid,
      now: now + 20_000,
      ttl: 10_000,
    });
    // Stale owner-a cannot renew or release owner-b's lock
    expect(() =>
      renewPublishLock(repo, "ep-1", "owner-a", { now: now + 21_000 }),
    ).toThrow(PublishLockError);
    releasePublishLock(repo, "ep-1", "owner-a");
    expect(() =>
      acquirePublishLock(repo, "ep-1", {
        owner: "owner-c",
        pid: process.pid,
        now: now + 21_000,
      }),
    ).toThrow(PublishLockError);
    releasePublishLock(repo, "ep-1", "owner-b");
    expect(
      acquirePublishLock(repo, "ep-1", {
        owner: "owner-c",
        pid: process.pid,
        now: now + 21_000,
      }).owner,
    ).toBe("owner-c");
    db.close();
  });
});

describe("upstream independent schedules (PR #81)", () => {
  it("validates strict schedule payloads and computes Shanghai cutoffs", () => {
    expect(
      normalizeSchedules({
        daemon: { mode: "daily", times: ["20:30", "08:00"] },
      }),
    ).toEqual({
      daemon: { mode: "daily", times: ["08:00", "20:30"] },
    });
    expect(() =>
      normalizeSchedules({ sales: { mode: "interval", minutes: 10 } }),
    ).toThrow(InvalidScheduleError);
    expect(() =>
      normalizeSchedules({
        daemon: { mode: "daily", times: ["08:00", "08:00"] },
      }),
    ).toThrow(InvalidScheduleError);

    // 2026-11-24 07:30 Shanghai -> cutoff hour 10 is previous day 2026/11/23
    const early = Date.parse("2026-11-24T07:30:00+08:00");
    expect(latestDailyDay(10, early)).toBe("2026/11/23");
    const morning = Date.parse("2026-11-24T09:00:00+08:00");
    expect(latestDailyDay(9, morning)).toBe("2026/11/24");

    const pub = Date.parse("2026-11-25T10:00:00+08:00");
    expect(
      eveningCheckDue(
        pub,
        Date.parse("2026-11-24T20:05:00+08:00"),
        Date.parse("2026-11-24T20:10:00+08:00"),
      ),
    ).toBe(true);
    expect(
      linkCheckDue(
        pub,
        Date.parse("2026-11-24T10:00:00+08:00"),
        0,
        Date.parse("2026-11-27T10:00:00+08:00"),
      ),
    ).toBe(true);
    expect(
      nextSlot({ mode: "daily", times: ["08:00", "20:00"] }, morning),
    ).toBe(Date.parse("2026-11-24T20:00:00+08:00"));
  });

  it("enforces optimistic lock on saveSchedules and runs due jobs once", async () => {
    const db = openDatabase(":memory:");
    const repo = new PublishRepository(db);
    const config = new PublishConfigService(repo);
    const initial = config.getSchedules();
    const updated = config.saveSchedules(
      {
        daemon: { mode: "interval", minutes: 30 },
      },
      initial,
    );
    expect(updated.daemon).toEqual({ mode: "interval", minutes: 30 });
    expect(() =>
      config.saveSchedules(
        {
          daemon: { mode: "interval", minutes: 15 },
        },
        initial,
      ),
    ).toThrow(ScheduleConflictError);

    const runtime = new PublishScheduleRuntime(repo, config);
    const t0 = 1_765_000_000_000;
    let ran = 0;
    await runtime.runIfDue("daemon", async () => {
      ran += 1;
    }, t0);
    await runtime.runIfDue("daemon", async () => {
      ran += 1;
    }, t0 + 1000);
    expect(ran).toBe(1);
    db.close();
  });
});

describe("upstream local archive notes (PR #80)", () => {
  it("reads/saves local edits with revision lock, resets fields, and hides episode dir", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-notes-"));
    tempDirs.push(dir);
    const db = openDatabase(":memory:");
    const repo = new PublishRepository(db);
    const service = new PublishArchiveNotesService(repo);
    repo.upsertEpisode({
      id: "ep-1",
      episode: 1,
      name: "第一期",
      dir,
      schedule: null,
    });
    repo.saveSnapshot("ep-1", {
      id: "ep-1",
      series: "AI 实战",
      episode: 3,
      platforms: {
        instagram: { caption: "IG 原文", tags: ["a", "b"] },
      },
    });
    repo.setTask("ep-1", "instagram", "published", "");

    const view = service.read("ep-1");
    expect(JSON.stringify(view)).not.toContain(dir);
    expect(view.series).toBe("AI 实战");
    expect(view.episode).toBe(3);
    expect(view.platforms[0]?.original).toEqual({
      title: "",
      body: "IG 原文",
      tags: "a、b",
    });

    const saved = service.save("ep-1", {
      revision: view.revision,
      changes: {
        series: "新系列",
        notes: "审核备注\n第二行",
        platforms: { instagram: { body: "本地修改" } },
      },
    });
    expect(saved.series).toBe("新系列");
    expect(saved.platforms[0]?.edits.body).toBe("本地修改");

    // Stale revision fails with 409
    expect(() =>
      service.save("ep-1", {
        revision: view.revision,
        changes: { series: "冲突" },
      }),
    ).toThrow(ArchiveNotesError);

    // Control characters rejected
    expect(() =>
      service.save("ep-1", {
        revision: saved.revision,
        changes: { series: "bad\nline" },
      }),
    ).toThrow(ArchiveNotesError);

    // Reset platform field to null removes local override
    const reset = service.save("ep-1", {
      revision: saved.revision,
      changes: { platforms: { instagram: { body: null } } },
    });
    expect(reset.platforms[0]?.edits).toEqual({});
    db.close();
  });
});
