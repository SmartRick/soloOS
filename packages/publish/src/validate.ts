import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PublishSettings } from "./config.js";
import { pluginDir } from "./plugin.js";

export async function validateProject(
  directory: string,
  settings: PublishSettings,
) {
  const { validate, PLATFORMS, len } = await import(
    pathToFileURL(
      path.join(pluginDir(settings), "lib", "bundle.js"),
    ).href
  );
  const project = JSON.parse(
    fs.readFileSync(path.join(directory, "publish.json"), "utf8"),
  );
  const files = new Set<string>();
  const walk = (current: string) => {
    for (const name of fs.readdirSync(current)) {
      if (name.startsWith(".")) continue;
      const file = path.join(current, name);
      try {
        const stat = fs.statSync(file);
        if (stat.isDirectory()) walk(file);
        else
          files.add(
            path.relative(directory, file).split(path.sep).join("/"),
          );
      } catch {
        // Ignore broken symlinks or inaccessible transient files.
      }
    }
  };
  walk(directory);
  const registerAbsRef = (candidate: unknown) => {
    if (typeof candidate !== "string" || !candidate.trim()) return;
    if (!path.isAbsolute(candidate)) return;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        files.add(candidate);
      }
    } catch {
      // Ignore unreadable external reference; validate() will report it missing.
    }
  };
  registerAbsRef(project.video);
  registerAbsRef(project.subtitle);
  for (const coverPath of Object.values(project.covers || {})) {
    registerAbsRef(coverPath);
  }
  for (const platform of Object.values(project.platforms || {}) as Array<any>) {
    registerAbsRef(platform?.video);
  }
  const { errors, warnings } = validate(project, files);
  if (project.video && files.has(project.video)) {
    try {
      const videoFile = path.isAbsolute(project.video)
        ? project.video
        : path.join(directory, project.video);
      const descriptor = fs.openSync(videoFile, "r");
      const buffer = Buffer.alloc(1 << 16);
      fs.readSync(descriptor, buffer, 0, buffer.length, 0);
      fs.closeSync(descriptor);
      let offset = 0;
      let first: string | null = null;
      while (offset + 8 <= buffer.length) {
        const size = buffer.readUInt32BE(offset);
        const type = buffer.toString(
          "latin1",
          offset + 4,
          offset + 8,
        );
        if (type === "moov" || type === "mdat") {
          first = type;
          break;
        }
        if (size < 8) break;
        offset += size;
      }
      if (first === "mdat")
        errors.push(
          `成片 ${project.video} 不是 faststart（moov 在文件尾），用 ffmpeg -c copy -movflags +faststart 重新封装`,
        );
    } catch (error) {
      warnings.push(
        `成片头部读取失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  const lines = [`工程：${project.name}（${project.id}）`];
  for (const [id, platform] of Object.entries(
    project.platforms || {},
  ) as Array<[string, any]>) {
    const spec = PLATFORMS[id];
    if (!spec || platform.skip) continue;
    lines.push(
      `  ${spec.name}：${Object.keys(spec.fields)
        .map(
          (key) =>
            `${key} ${len(platform[key])}/${spec.fields[key][1]}`,
        )
        .join("，")}；封面 ${(platform.covers || []).join("+") || "无"}`,
    );
  }
  for (const warning of warnings)
    lines.push(`⚠️  ${warning}`);
  for (const error of errors) lines.push(`❌ ${error}`);
  lines.push(
    errors.length
      ? `校验未通过：${errors.length} 个问题`
      : "✅ 校验通过",
  );
  return {
    ok: !errors.length,
    errors,
    warnings,
    text: lines.join("\n"),
  };
}
