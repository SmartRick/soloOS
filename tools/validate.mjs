// 校验一期的 publish.json：文件齐全、各平台字段和字数、成片是 faststart。
// 字段规则来自麦田发布助手的 lib/bundle.js，跟着插件一起更新。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pluginDir } from './plugin.mjs';

export async function validateProject(dir) {
  const { validate, PLATFORMS, len } = await import(
    pathToFileURL(path.join(pluginDir(), 'lib', 'bundle.js')).href
  );
  const project = JSON.parse(
    fs.readFileSync(path.join(dir, 'publish.json'), 'utf8'),
  );
  const files = new Set();
  const walk = (current) =>
    fs.readdirSync(current).forEach((name) => {
      const file = path.join(current, name);
      fs.statSync(file).isDirectory()
        ? walk(file)
        : files.add(
            path.relative(dir, file).split(path.sep).join('/'),
          );
    });
  walk(dir);
  const { errors, warnings } = validate(project, files);
  // moov 必须在文件头，否则小红书报「无视频流信息」、抖音不出表单
  if (project.video && files.has(project.video)) {
    try {
      const descriptor = fs.openSync(
        path.join(dir, project.video),
        'r',
      );
      const buffer = Buffer.alloc(1 << 16);
      fs.readSync(descriptor, buffer, 0, buffer.length, 0);
      fs.closeSync(descriptor);
      let offset = 0;
      let first = null;
      while (offset + 8 <= buffer.length) {
        const size = buffer.readUInt32BE(offset);
        const type = buffer.toString(
          'latin1',
          offset + 4,
          offset + 8,
        );
        if (type === 'moov' || type === 'mdat') {
          first = type;
          break;
        }
        if (size < 8) break;
        offset += size;
      }
      if (first === 'mdat')
        errors.push(
          `成片 ${project.video} 不是 faststart（moov 在文件尾），用 ffmpeg -c copy -movflags +faststart 重新封装`,
        );
    } catch (error) {
      warnings.push(`成片头部读取失败：${error.message}`);
    }
  }
  const lines = [`工程：${project.name}（${project.id}）`];
  for (const [id, platform] of Object.entries(
    project.platforms || {},
  )) {
    const spec = PLATFORMS[id];
    if (!spec || platform.skip) continue;
    lines.push(
      `  ${spec.name}：${Object.keys(spec.fields)
        .map(
          (key) =>
            `${key} ${len(platform[key])}/${spec.fields[key][1]}`,
        )
        .join('，')}；封面 ${(platform.covers || []).join('+') || '无'}`,
    );
  }
  for (const warning of warnings) lines.push(`⚠️  ${warning}`);
  for (const error of errors) lines.push(`❌ ${error}`);
  lines.push(
    errors.length
      ? `校验未通过：${errors.length} 个问题`
      : '✅ 校验通过',
  );
  return {
    ok: !errors.length,
    errors,
    warnings,
    text: lines.join('\n'),
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('用法：node tools/validate.mjs <工程目录>');
    process.exit(2);
  }
  const result = await validateProject(path.resolve(dir));
  console.log(result.text);
  process.exit(result.ok ? 0 : 1);
}
