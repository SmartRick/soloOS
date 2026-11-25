import { describe, expect, it } from "vitest";
import { openDatabase } from "@maitian/db";
import { createCoreServices } from "../src/index.js";
import type { DataXClient } from "@maitian/datax";

const fakeDatax = {} as DataXClient;

describe("core services", () => {
  it("creates personas and routes accounts to the right persona", () => {
    const db = openDatabase(":memory:");
    const services = createCoreServices(db, fakeDatax);
    const persona = services.personas.create({
      name: "小说写作技巧",
      vertical: "网文写作",
      positioning: "帮新人作者写出能签约的开篇",
      audience: "18-30 岁新人作者",
      goal: "涨粉",
      motivation: "",
      tone: "直接",
      taboos: ["洗稿"],
      formats: ["口播"],
      cadence: "每周 3 条",
      keywords: [{ keyword: "黄金三章", kind: "include", weight: 1 }],
    });

    const account = services.accounts.add(persona.id, {
      platform: "xiaohongshu",
      displayName: "小说号",
      uid: "uid-1",
      enabled: true,
    });
    expect(account.personaId).toBe(persona.id);
    expect(account.id).toBe("xiaohongshu");
    expect(services.accounts.list(persona.id)).toHaveLength(1);

    const other = services.personas.create({
      name: "知识管理",
      vertical: "PKM",
      positioning: "",
      audience: "",
      goal: "",
      motivation: "",
      tone: "",
      taboos: [],
      formats: [],
      cadence: "",
      keywords: [],
    });
    expect(services.accounts.list(other.id)).toHaveLength(0);
    expect(services.personas.context(persona.id)?.accounts).toHaveLength(1);
    db.close();
  });
});
