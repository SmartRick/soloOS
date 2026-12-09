#!/usr/bin/env node
// 麦田命令行：把常用动作转成新服务的 HTTP 接口，替代旧 src/hub.mjs 的 CLI。
// 用法：node tools/maitian.mjs <命令> [...参数]
// 服务地址默认 http://127.0.0.1:8790，可用 MAITIAN_API 覆盖。
import path from 'node:path';

const BASE = (process.env.MAITIAN_API || 'http://127.0.0.1:8790').replace(
  /\/$/,
  '',
);
const KEY = process.env.MAITIAN_KEY || '';

async function request(method, route, body) {
  const url = new URL(`${BASE}${route}`);
  const headers = {};
  if (KEY) headers['x-maitian-key'] = KEY;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* 纯文本 */
  }
  if (!response.ok) {
    throw new Error(
      data && typeof data === 'object'
        ? data.message || data.error || text
        : text,
    );
  }
  return data;
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return false;
  args.splice(index, 1);
  return true;
}

function option(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  const value = args[index + 1];
  args.splice(index, value && !value.startsWith('--') ? 2 : 1);
  return value && !value.startsWith('--') ? value : null;
}

function list(value) {
  return typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

const argv = process.argv.slice(2);
const command = argv.shift();
const args = [...argv];
const only = list(option(args, '--only'));
const skip = list(option(args, '--skip'));
const force = flag(args, '--force');
const now = flag(args, '--now');
const sendNotify = flag(args, '--notify');
const url = option(args, '--url');

try {
  let result;
  if (command === 'plan') {
    result = await request(
      'POST',
      '/api/publish/plan',
      args[0] ? { dir: path.resolve(args[0]) } : {},
    );
  } else if (command === 'adopt') {
    if (!args[0]) throw new Error('用法：maitian adopt <工程目录>');
    result = await request('POST', '/api/publish/adopt', {
      dir: path.resolve(args[0]),
    });
  } else if (command === 'run') {
    if (!args[0]) throw new Error('用法：maitian run <工程目录>');
    result = await request('POST', '/api/publish/run', {
      dir: path.resolve(args[0]),
      only: only.length ? only : null,
      force,
      now,
    });
  } else if (command === 'submit') {
    if (!args[0] || !args[1])
      throw new Error('用法：maitian submit <id> <平台>');
    result = await request('POST', '/api/publish/submit', {
      id: args[0],
      platform: args[1],
    });
  } else if (command === 'sync') {
    if (!args[0]) throw new Error('用法：maitian sync <id>');
    result = await request(
      'POST',
      `/api/publish/episodes/${encodeURIComponent(args[0])}/sync`,
      only.length ? { platforms: only } : {},
    );
  } else if (command === 'metrics') {
    const payload = skip.length ? { skip } : {};
    result = args[0]
      ? await request(
          'POST',
          `/api/publish/episodes/${encodeURIComponent(args[0])}/metrics`,
          payload,
        )
      : await request('POST', '/api/publish/metrics', payload);
  } else if (command === 'followers') {
    result = await request('POST', '/api/publish/followers', {
      ...(only.length ? { only } : {}),
      ...(skip.length ? { skip } : {}),
    });
  } else if (command === 'metrics-accounts') {
    result = await request('POST', '/api/publish/account-traffic', {
      ...(skip.length ? { skip } : {}),
    });
  } else if (command === 'metrics-login') {
    if (!args[0]) throw new Error('用法：maitian metrics-login bilibili@账号');
    result = await request('POST', '/api/publish/account-login', {
      id: args[0],
    });
  } else if (command === 'doctor') {
    result = await request('POST', '/api/publish/doctor', {
      ...(only.length ? { platforms: only } : {}),
    });
  } else if (command === 'login') {
    result = await request('POST', '/api/publish/login', {
      ...(only.length ? { platforms: only } : {}),
    });
  } else if (command === 'status') {
    result = args[0]
      ? await request(
          'GET',
          `/api/publish/episodes/${encodeURIComponent(args[0])}`,
        )
      : await request('GET', '/api/publish/episodes');
  } else if (command === 'review') {
    if (!args[0]) throw new Error('用法：maitian review <id> [天数] [--notify]');
    const days = args[1] ? Number(args[1]) : 1;
    const data = await request(
      'POST',
      `/api/publish/reviews/${encodeURIComponent(args[0])}`,
      { days: Number.isFinite(days) && days > 0 ? Math.round(days) : 1, notify: sendNotify },
    );
    result = data?.text ?? data;
  } else if (command === 'weekly') {
    const data = await request('POST', '/api/publish/reviews/weekly', {
      notify: sendNotify,
    });
    result = data?.text ?? data;
  } else if (command === 'notify-test') {
    result = await request('POST', '/api/publish/notify-test', {
      ...(args[0] ? { message: args.join(' ') } : {}),
    });
  } else if (command === 'mark') {
    if (!args[0] || !args[1] || !args[2])
      throw new Error('用法：maitian mark <id> <平台> <状态> [备注] [--url 链接]');
    result = await request(
      'PATCH',
      `/api/publish/episodes/${encodeURIComponent(
        args[0],
      )}/tasks/${encodeURIComponent(args[1])}`,
      {
        state: args[2],
        detail: args[3] || '人工标注',
        ...(url && typeof url === 'string' ? { url } : {}),
      },
    );
  } else {
    console.log(`麦田命令：
  plan [工程目录]                 登记计划；不带目录 = 扫 rootPath
  adopt <工程目录>                登记已发过的期，不上传
  run <工程目录> [--only a,b] [--force] [--now]
  submit <id> <平台>              手动补交 X/YouTube/Instagram/Threads
  sync <id> [--only a,b]          取链接、回填状态
  metrics [id] [--skip a,b]      采一期或全部流量
  followers [--only/--skip]      采粉丝
  metrics-accounts [--skip a,b]  采账号作品流量
  metrics-login bilibili@账号     打开该账号的登录页
  review <id> [天数] [--notify]  查看/推送单期复盘
  weekly [--notify]              查看/推送周报
  notify-test [文案]             发送飞书测试通知
  doctor [--only a,b]            查登录
  login [--only a,b]             打开登录页
  status [id]                    看状态
  mark <id> <平台> <状态> [备注] [--url 链接]

服务地址：${BASE}（MAITIAN_API 可改）`);
    process.exit(command ? 1 : 0);
  }
  if (typeof result === 'string') console.log(result);
  else console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
