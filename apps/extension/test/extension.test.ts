import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const extRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(extRoot, "src");

describe("@maitian/extension", () => {
  it("contains a valid MV3 manifest stripped of store signature fields", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(srcDir, "manifest.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe("麦田发布助手");
    expect(manifest.version).toBe("0.5.1");
    expect("key" in manifest).toBe(false);
    expect("update_url" in manifest).toBe(false);
    expect(fs.existsSync(path.join(extRoot, "LICENSE"))).toBe(true);
    expect(fs.existsSync(path.join(extRoot, "NOTICE"))).toBe(true);
  });

  it("ships all required extension runtime entry files", () => {
    for (const rel of [
      "background.js",
      "sidepanel.html",
      "sidepanel.js",
      "sidepanel.css",
      "video.js",
      "icons/icon16.png",
      "icons/icon48.png",
      "icons/icon128.png",
      "lib/publish.js",
      "lib/bundle.js",
      "lib/cdp.js",
    ]) {
      expect(fs.existsSync(path.join(srcDir, rel)), rel).toBe(true);
    }
  });

  it("exports platform specs and validates publish.json bundles", async () => {
    const bundle = (await import(
      pathToFileURL(path.join(srcDir, "lib", "bundle.js")).href
    )) as {
      PLATFORMS: Record<string, { name: string }>;
      validate: (
        data: Record<string, unknown>,
        files?: Set<string> | null,
      ) => { errors: string[]; warnings: string[] };
    };
    expect(Object.keys(bundle.PLATFORMS)).toEqual(
      expect.arrayContaining([
        "bilibili",
        "xhs",
        "douyin",
        "channels",
        "youtube",
        "x",
        "instagram",
      ]),
    );
    const bad = bundle.validate({ version: 2 }, new Set());
    expect(bad.errors.length).toBeGreaterThan(0);

    const ok = bundle.validate(
      {
        version: 1,
        video: "成片.mp4",
        covers: { "4x3": "封面/4x3.png" },
        platforms: {
          bilibili: { title: "测试标题", desc: "简介", tags: ["测试"] },
        },
      },
      new Set(["成片.mp4", "封面/4x3.png"]),
    );
    expect(ok.errors).toEqual([]);
  });
});
