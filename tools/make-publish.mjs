// 从发布素材 md 生成 publish.json，写进 NAS 工程目录，并校验。
// 用法：node tools/make-publish.mjs <发布素材.md> <工程目录> [--require 账号名标签] [--schedule "2026-11-05 18:00"]
//
// md 约定（发布 skill 的模板，见麦田仓库 skills/maitian-publish）：
//   头部：「> 序号：31」「> 定时发布：2026-11-05 18:00」
//   ## 三、B站       **标题：** / **简介：** / **标签：**（#标签 空格分隔）
//   ## 四、小红书     **标题：** / **正文：**（正文最后一行是 #话题）
//   ## 五、抖音       **标题：** / **正文：**
//   ## 六、视频号     **短标题：** / **描述：**
//   ## 快手          **标题：** / **正文：**（可选；封面 4:3，其次 3:4）
//   ## 知乎          **标题：** / **正文：**（可选；封面 16:9，其次 4:3、3:4）
//   ## 公众号        **标题：** / **摘要：**（可选） / **正文：**（可选；封面 16:9，其次 4:3、3:4）
//   ## 七、YouTube   **标题：** / **简介：** / **标签：**（逗号分隔）
//   ## 八、X         整节就是推文
//   ## 九、Instagram 整节就是配文（链接点不了，话题标签写在末尾）
//   ## 十一、Threads  整节就是帖子（≤500 字；「> 」开头的说明行会去掉；可选一行「**话题：** xxx」，只能 1 个）
// 工程目录里：成片.mp4、封面/cover-3x4.png、cover-4x3.png、cover-16x9.jpg（有哪个用哪个）
import {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, relative, basename, dirname, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pluginDir } from './plugin.mjs';
// 字段规则来自麦田发布助手（默认是商店版，跟着插件自动更新）
const { validate } = await import(
  pathToFileURL(join(pluginDir(), 'lib', 'bundle.js')).href
);

const args = process.argv.slice(2);
const opt = (key) => {
  const index = args.indexOf(key);
  return index >= 0 ? args.splice(index, 2)[1] : null;
};
const require_ = opt('--require') || process.env.PUBLISH_REQUIRE_TAG || '';
const scheduleArg = opt('--schedule');
const [mdPath, dir] = args;
if (!mdPath || !dir) {
  console.error(
    '用法：node tools/make-publish.mjs <发布素材.md> <工程目录> [--require 标签] [--schedule "YYYY-MM-DD HH:mm"]',
  );
  process.exit(2);
}

const md = readFileSync(mdPath, 'utf8').replace(/\r\n/g, '\n');
const clean = (text) =>
  text
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .trim();

// 按「## 一、xxx」切节，节名去掉序号
const sections = {};
md.split(/\n(?=## )/).forEach((chunk) => {
  const match = chunk.match(/^## (?:[一二三四五六七八九十〇]+、)?(.+)\n/);
  if (match) {
    sections[match[1].trim()] = chunk
      .slice(match[0].length)
      .replace(/\n---\s*$/, '')
      .trim();
  }
});
const sec = (name) => {
  const key = Object.keys(sections).find((item) => item.startsWith(name));
  return key ? sections[key] : null;
};
// 取 **标签：** 后到下一个 **xx：** 之前的内容
function field(text, label) {
  const pattern = new RegExp(
    `\\*\\*${label}：\\*\\*[^\\n]*\\n([\\s\\S]*?)(?=\\n\\*\\*[^*\\n]+：\\*\\*|$)`,
  );
  const match = text.match(pattern);
  return match ? clean(match[1]) : null;
}
const hashTags = (line) =>
  (line.match(/#[^\s#]+/g) || []).map((tag) => tag.slice(1));
// 正文最后一行如果全是 #话题，拆出来
function splitTopics(body) {
  const lines = body.split('\n');
  const last = lines[lines.length - 1].trim();
  if (last && last.split(/\s+/).every((word) => word.startsWith('#')))
    return {
      body: clean(lines.slice(0, -1).join('\n')),
      topics: hashTags(last),
    };
  return { body, topics: [] };
}

const header = (key) => {
  const match = md.match(
    new RegExp(`^> ${key}：\\s*(.+?)\\s*$`, 'm'),
  );
  return match ? match[1] : null;
};
const title = (md.match(/^# (.+)$/m) || [])[1] || basename(dir);
const episode = +header('序号') || undefined;

let schedule = scheduleArg || header('定时发布');
if (schedule && !/T/.test(schedule))
  schedule = `${schedule.trim().replace(' ', 'T')}:00+08:00`;

// 工程目录里的文件
const files = [];
const walk = (current) =>
  readdirSync(current).forEach((name) => {
    const file = join(current, name);
    statSync(file).isDirectory()
      ? walk(file)
      : files.push(relative(dir, file).split(sep).join('/'));
  });
walk(dir);
const video = files.includes('成片.mp4') ? '成片.mp4' : null;
const covers = {};
for (const [key, name] of [
  ['3x4', 'cover-3x4.png'],
  ['4x3', 'cover-4x3.png'],
  ['16x9', 'cover-16x9.jpg'],
])
  if (files.includes(`封面/${name}`))
    covers[key] = `封面/${name}`;
const has = (key) => !!covers[key];
const pick = (...keys) => keys.filter(has);

const platforms = {};
let section;
if ((section = sec('B站')))
  platforms.bilibili = {
    covers: pick('4x3'),
    title: field(section, '标题'),
    desc: field(section, '简介'),
    tags: hashTags(field(section, '标签') || ''),
  };
if ((section = sec('小红书'))) {
  const body = splitTopics(field(section, '正文') || '');
  platforms.xhs = {
    covers: pick('3x4'),
    title: field(section, '标题'),
    body: body.body,
    topics: body.topics,
  };
}
if ((section = sec('抖音'))) {
  const body = splitTopics(field(section, '正文') || '');
  platforms.douyin = {
    covers: pick('4x3', '3x4'),
    title: field(section, '标题'),
    body: body.body,
    topics: body.topics,
  };
}
if ((section = sec('视频号'))) {
  const body = splitTopics(field(section, '描述') || '');
  platforms.channels = {
    covers: pick('4x3', '3x4'),
    shortTitle: field(section, '短标题'),
    body: body.body,
    topics: body.topics,
  };
}
if ((section = sec('快手'))) {
  const body = splitTopics(field(section, '正文') || '');
  platforms.kuaishou = {
    covers: pick('4x3', '3x4'),
    title: field(section, '标题'),
    body: body.body,
    topics: body.topics,
  };
}
if ((section = sec('知乎'))) {
  const body = splitTopics(field(section, '正文') || '');
  platforms.zhihu = {
    covers: pick('16x9', '4x3', '3x4'),
    title: field(section, '标题'),
    body: body.body,
    topics: body.topics,
  };
}
if ((section = sec('公众号'))) {
  const wBody = field(section, '正文') || clean(section);
  const wDigest = field(section, '摘要');
  platforms.wechat = {
    covers: pick('16x9', '4x3', '3x4'),
    title: field(section, '标题') || title,
    ...(wDigest ? { digest: wDigest } : {}),
    body: wBody,
  };
}
if ((section = sec('YouTube')))
  platforms.youtube = {
    covers: pick('16x9'),
    title: field(section, '标题'),
    desc: field(section, '简介'),
    tags: (field(section, '标签') || '')
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean),
  };
if ((section = sec('X')))
  platforms.x = { covers: [], text: clean(section) };

if ((section = sec('Instagram')))
  platforms.instagram = {
    covers: pick('16x9', '4x3').slice(0, 1),
    ...(files.includes('成片-ig.mp4')
      ? { video: '成片-ig.mp4' }
      : {}),
    caption: clean(
      section
        .split('\n')
        .filter((line) => !/^>/.test(line))
        .join('\n'),
    ),
  };
if ((section = sec('Threads'))) {
  const topic = section.match(/^\*\*话题：\*\*[ \t]*(.+)$/m);
  platforms.threads = {
    covers: [],
    text: clean(
      section
        .replace(topic ? topic[0] : '', '')
        .split('\n')
        .filter((line) => !/^>/.test(line))
        .join('\n'),
    ),
    ...(topic
      ? { topic: topic[1].trim().replace(/^#/, '') }
      : {}),
  };
}

// 成片时长（秒）：有 ffprobe 就读出来，给需要时长的平台用
let durationSec;
if (video) {
  try {
    durationSec = Math.round(
      +execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        join(dir, video),
      ])
        .toString()
        .trim(),
    );
  } catch {
    /* 没装 ffprobe */
  }
}

const out = {
  version: 1,
  id: basename(dir),
  ...(episode ? { episode } : {}),
  name: title,
  source: mdPath.replace(/^.*?[/\\]doc[/\\]/, ''),
  ...(files.includes('发布素材.md')
    ? { source_backup: '发布素材.md' }
    : {}),
  video,
  ...(durationSec ? { durationSec } : {}),
  ...(files.includes('字幕.srt') ? { subtitle: '字幕.srt' } : {}),
  requiredTags: require_ ? [require_] : [],
  ...(schedule ? { schedule } : {}),
  covers,
  platforms,
};
// 本机私有扩展（不提交）：可以往 out.platforms 里加自己的平台
const localExt = join(
  dirname(fileURLToPath(import.meta.url)),
  'make-publish.local.mjs',
);
if (existsSync(localExt)) {
  const extension = await import(pathToFileURL(localExt).href);
  if (extension.extend)
    extension.extend({
      out,
      sec,
      field,
      header,
      md,
      covers,
      pick,
    });
}

// 重新生成时保留手动加的 skip（比如某平台已经发过）
const target = join(dir, 'publish.json');
if (existsSync(target)) {
  const old = JSON.parse(readFileSync(target, 'utf8'));
  for (const [key, platform] of Object.entries(old.platforms || {}))
    if (platform.skip && out.platforms[key])
      out.platforms[key].skip = platform.skip;
}
writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`);

const { errors, warnings } = validate(out, new Set(files));
// Instagram 网页上传单个文件最大 1GB（PolarisCreationConstants.MAX_FILE_SIZE）：成片太大要先转一版
if (
  out.platforms.instagram &&
  !out.platforms.instagram.video &&
  video &&
  statSync(join(dir, video)).size > 1e9
) {
  warnings.push(
    `Instagram：成片 ${(statSync(join(dir, video)).size / 1e9).toFixed(
      2,
    )}GB，超过网页上传 1GB 上限，先转一版放进工程目录（ffmpeg -i 成片.mp4 -r 30 -c:v h264_videotoolbox -b:v 5000k -c:a aac -b:a 128k -movflags +faststart 成片-ig.mp4），重新生成时会自动给 Instagram 用`,
  );
}
console.log(`已写入 ${target}`);
console.log(
  `平台：${Object.keys(platforms).join('、')}；封面：${Object.keys(
    covers,
  ).join(' / ')}；定时：${schedule || '无'}`,
);
warnings.forEach((warning) => console.log(`⚠️  ${warning}`));
errors.forEach((error) => console.log(`❌ ${error}`));
console.log(
  errors.length
    ? `校验未通过：${errors.length} 个问题`
    : '✅ 校验通过',
);
process.exit(errors.length ? 1 : 0);
