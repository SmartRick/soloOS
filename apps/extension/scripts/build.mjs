import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const distDir = path.join(root, "dist");
const checkScript = path.join(root, "scripts", "check.mjs");

function buildOnce() {
  execFileSync(process.execPath, [checkScript, "src"], { stdio: "inherit" });
  fs.rmSync(distDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  fs.mkdirSync(distDir, { recursive: true });
  fs.cpSync(srcDir, distDir, { recursive: true });
  for (const meta of ["LICENSE", "NOTICE"]) {
    const file = path.join(root, meta);
    if (fs.existsSync(file)) {
      fs.copyFileSync(file, path.join(distDir, meta));
    }
  }
  execFileSync(process.execPath, [checkScript, "dist"], { stdio: "inherit" });
  console.log(`[@maitian/extension] built -> ${distDir}`);
}

buildOnce();

if (process.argv.includes("--watch")) {
  let timer = null;
  console.log(`[@maitian/extension] watching ${srcDir} ...`);
  fs.watch(srcDir, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        buildOnce();
      } catch (error) {
        console.error(
          "[@maitian/extension] rebuild failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }, 120);
  });
}
