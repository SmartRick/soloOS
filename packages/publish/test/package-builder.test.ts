import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildPublishPackage,
  safePackageDirName,
  writePublishPackageFiles,
} from "../src/package-builder.js";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("publish package builder", () => {
  it("generates make-publish compatible markdown sections and length warnings", () => {
    const longTitle = "这是一个非常非常非常非常长用来触发各平台标题字数提醒的测试标题内容超过三十字";
    const pkg = buildPublishPackage({
      libraryItemId: 42,
      episode: 18,
      series: "效率实战",
      title: longTitle,
      angle: "用一套标准工作流把灵感变成多平台发布工程",
      body: "第一步拆选题，第二步写正文，第三步按平台规则适配。",
      tags: ["#效率工具", "自媒体", "效率工具"],
      platforms: [
        "bilibili",
        "xhs",
        "douyin",
        "channels",
        "kuaishou",
        "zhihu",
        "youtube",
        "x",
        "instagram",
        "threads",
      ],
      schedule: "2026-12-10 18:30",
      accountName: "麦田测试号",
    });

    expect(pkg.schedule).toBe("2026-12-10T18:30:00+08:00");
    expect(pkg.markdown).toContain("> 序号：18");
    expect(pkg.markdown).toContain("> 系列：效率实战");
    expect(pkg.markdown).toContain("> 定时发布：2026-12-10 18:30");
    expect(pkg.markdown).toContain("## 三、B站");
    expect(pkg.markdown).toContain("## 四、小红书");
    expect(pkg.markdown).toContain("## 五、抖音");
    expect(pkg.markdown).toContain("## 六、视频号");
    expect(pkg.markdown).toContain("## 快手");
    expect(pkg.markdown).toContain("## 知乎");
    expect(pkg.markdown).toContain("## 七、YouTube");
    expect(pkg.markdown).toContain("## 八、X");
    expect(pkg.markdown).toContain("## 九、Instagram");
    expect(pkg.markdown).toContain("## 十一、Threads");

    const platforms = pkg.publishJson.platforms as Record<
      string,
      Record<string, unknown>
    >;
    expect(Array.from(String(platforms.xhs?.title ?? "")).length).toBeLessThanOrEqual(20);
    expect(Array.from(String(platforms.douyin?.title ?? "")).length).toBeLessThanOrEqual(30);
    expect(platforms.bilibili?.tags).toEqual(["效率工具", "自媒体"]);
    expect(platforms.threads?.topic).toBe("效率工具");
    expect(pkg.warnings.some((w) => w.includes("小红书标题"))).toBe(true);
    expect(pkg.warnings.some((w) => w.includes("抖音标题"))).toBe(true);
    expect(pkg.warnings.some((w) => w.includes("成片.mp4"))).toBe(true);
  });

  it("sanitizes unsafe directory names", () => {
    expect(safePackageDirName("../secret/../../ep:01?*", "fallback")).toBe(
      "secret-ep-01",
    );
    expect(safePackageDirName("...", "fallback")).toBe("fallback");
  });

  it("writes files and preserves existing skip flags on regenerate", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maitian-pkg-"));
    dirs.push(dir);
    fs.writeFileSync(
      path.join(dir, "publish.json"),
      JSON.stringify({
        platforms: { xhs: { skip: "已手动发布" } },
      }),
      "utf8",
    );

    const pkg = buildPublishPackage({
      title: "保留 skip 测试",
      body: "正文内容",
      platforms: ["bilibili", "xhs"],
    });
    const written = writePublishPackageFiles(dir, pkg);
    expect(fs.existsSync(written.markdownPath)).toBe(true);
    expect(fs.existsSync(written.jsonPath)).toBe(true);

    const saved = JSON.parse(fs.readFileSync(written.jsonPath, "utf8")) as {
      platforms: Record<string, { skip?: string }>;
    };
    expect(saved.platforms.xhs?.skip).toBe("已手动发布");
    expect(saved.platforms.bilibili?.skip).toBeUndefined();
  });

  it("strips inline markdown images and heading markers when building plain-text platform copy", () => {
    const pkg = buildPublishPackage({
      title: "带图笔记转发布包",
      body: "## 第一步\n\n**加粗结论**，参考 [链接](https://example.com)。\n\n![示意图](/api/personas/p1/attachments/att_123/file)\n\n> 引用提醒",
      platforms: ["xhs", "x"],
    });
    const platforms = pkg.publishJson.platforms as Record<
      string,
      Record<string, string>
    >;
    expect(platforms.xhs?.body).not.toContain("/api/personas/");
    expect(platforms.xhs?.body).not.toContain("## ");
    expect(platforms.xhs?.body).not.toContain("**");
    expect(platforms.xhs?.body).toContain("第一步");
    expect(platforms.xhs?.body).toContain("加粗结论");
    expect(platforms.xhs?.body).toContain("链接");
    expect(pkg.warnings.some((w) => w.includes("1 张内联 Markdown 图片"))).toBe(
      true,
    );
  });
});
