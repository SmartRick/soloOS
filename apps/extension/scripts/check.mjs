import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targetArg = process.argv[2];
const targetDir = targetArg ? path.resolve(root, targetArg) : path.join(root, "src");

function walkJs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, out);
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

const manifestPath = path.join(targetDir, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  throw new Error(`Missing manifest.json at ${manifestPath}`);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.manifest_version !== 3) {
  throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}
if (!manifest.name || !manifest.version) {
  throw new Error("manifest.json must declare name and version");
}
if ("key" in manifest || "update_url" in manifest) {
  throw new Error("manifest.json must not retain Chrome Web Store key or update_url");
}

const requiredFiles = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.icons ?? {}),
  "lib/publish.js",
  "lib/bundle.js",
  "lib/cdp.js",
].filter((item) => typeof item === "string" && item.length > 0);

for (const rel of requiredFiles) {
  const full = path.join(targetDir, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required extension file: ${rel}`);
  }
}

const jsFiles = walkJs(targetDir);
for (const file of jsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
}

console.log(
  `[@maitian/extension] check ok (${path.relative(root, targetDir) || "."}: v${manifest.version}, ${jsFiles.length} JS files)`,
);
