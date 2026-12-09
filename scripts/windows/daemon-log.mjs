// 通过 `node --import ./scripts/windows/daemon-log.mjs apps/server/dist/index.js` 预加载，
// 将 stdout/stderr 与未捕获异常同步追加写入 data/daemon.log，并脱敏 ?key=。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dataDir = process.env.MAITIAN_DATA_DIR
  ? path.resolve(root, process.env.MAITIAN_DATA_DIR)
  : path.join(root, 'data');
const logPath = path.join(dataDir, 'daemon.log');

// 通知 Fastify logger 通过 process.stdout.write 输出，避免 pino sonic-boom 绕过重定向。
if (!process.env.MAITIAN_LOG_FILE) {
  process.env.MAITIAN_LOG_FILE = logPath;
}

let fd = null;
let warned = false;

function warnOnce(error) {
  if (warned) return;
  warned = true;
  try {
    fs.writeSync(2, `麦田运行日志写入失败 ${error?.message || error}\n`);
  } catch {
    // Ignore stderr failure.
  }
}

function sanitize(text) {
  return String(text).replace(/(\?key=)[^&#\s"]+/g, '$1[已隐藏]');
}

function writeLog(chunk, encoding) {
  const text = Buffer.isBuffer(chunk)
    ? chunk.toString(typeof encoding === 'string' ? encoding : 'utf8')
    : String(chunk);
  const safe = sanitize(text);
  try {
    if (fd === null) {
      fs.mkdirSync(dataDir, { recursive: true });
      fd = fs.openSync(logPath, 'a');
    }
    fs.writeSync(fd, safe);
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
      fd = null;
    }
    warnOnce(error);
  }
}

function intercept(stream) {
  const original = stream.write.bind(stream);
  stream.write = (chunk, encoding, callback) => {
    const enc = typeof encoding === 'string' ? encoding : undefined;
    writeLog(chunk, enc);
    return original(chunk, encoding, callback);
  };
}

function lifecycle(message) {
  writeLog(`[${new Date().toISOString()}] ${message}\n`);
}

intercept(process.stdout);
intercept(process.stderr);
lifecycle('启动麦田守护进程');

process.on('uncaughtExceptionMonitor', (error) => {
  writeLog(`${error?.stack || error}\n`);
});

process.on('exit', (code) => {
  lifecycle(`麦田守护进程退出（状态 ${code}）`);
  if (fd !== null) {
    try {
      fs.closeSync(fd);
    } catch {
      // Ignore close error.
    }
    fd = null;
  }
});
