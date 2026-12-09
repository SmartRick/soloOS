import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface PickPathFilter {
  name: string;
  extensions: string[];
}

export interface PickPathOptions {
  mode: "directory" | "file";
  title?: string;
  initialPath?: string;
  baseDir?: string;
  filters?: PickPathFilter[];
  signal?: AbortSignal;
}

export interface PickPathResult {
  cancelled: boolean;
  path: string | null;
}

export class PathPickerBusyError extends Error {
  constructor() {
    super("已有系统选择窗口打开，请先在桌面或任务栏完成选择，或点击取消重试");
    this.name = "PathPickerBusyError";
  }
}

export class PathPickerUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathPickerUnsupportedError";
  }
}

function expandHome(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function resolveInitialDirectory(
  initialPath?: string,
  baseDir?: string,
): string {
  if (!initialPath?.trim()) return "";
  try {
    const expanded = expandHome(initialPath);
    const resolved = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(baseDir ?? process.cwd(), expanded);
    if (!fs.existsSync(resolved)) {
      const parent = path.dirname(resolved);
      return parent && fs.existsSync(parent) && fs.statSync(parent).isDirectory()
        ? parent
        : "";
    }
    const stat = fs.statSync(resolved);
    return stat.isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    return "";
  }
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/\r|\n|\0/g, " ").replace(/'/g, "''")}'`;
}

export function buildWindowsFilterString(filters?: PickPathFilter[]): string {
  if (!filters?.length) return "所有文件 (*.*)|*.*";
  const parts: string[] = [];
  for (const filter of filters) {
    const safeName = filter.name.replace(/[|\r\n\0]/g, " ").trim() || "文件";
    const exts = filter.extensions
      .map((ext) => ext.replace(/[^a-zA-Z0-9*]/g, "").toLowerCase())
      .filter(Boolean);
    if (!exts.length) continue;
    const patterns = exts.map((ext) => (ext === "*" ? "*.*" : `*.${ext}`)).join(";");
    parts.push(`${safeName} (${patterns})|${patterns}`);
  }
  parts.push("所有文件 (*.*)|*.*");
  return parts.join("|");
}

export function formatPickerError(error: unknown): string {
  const rec = error as { stderr?: string; message?: string } | null;
  const stderr = typeof rec?.stderr === "string" ? rec.stderr : "";
  if (stderr) {
    const xmlErrors = [...stderr.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)]
      .map((match) =>
        match[1]!
          .replace(/_x000D__x000A_/g, " ")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .trim(),
      )
      .filter((line) => line && !/^所在位置|^At line:|^\+ |CategoryInfo|FullyQualifiedErrorId/.test(line));
    if (xmlErrors.length) return xmlErrors[0]!;
    const plain = stderr.replace(/#< CLIXML[\s\S]*$/i, "").trim();
    if (plain) return plain.split(/\r?\n/)[0]!.slice(0, 180);
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (/powershell\.exe.*-EncodedCommand/i.test(msg)) {
    return "PowerShell 执行失败，请确认本机允许弹出桌面选择窗口，或直接改用浏览器上传";
  }
  return msg.slice(0, 180);
}

export function buildWindowsPickerScript(options: PickPathOptions): string {
  const title =
    options.title?.trim() ||
    (options.mode === "directory" ? "选择文件夹" : "选择文件");
  const initialDir = resolveInitialDirectory(options.initialPath, options.baseDir);

  // Use a transparent centered topmost owner + Win32 SwitchToThisWindow/ShowWindow
  // so Windows 10/11 never spawns OpenFileDialog off-screen (-32000,-32000) or hidden behind Chrome.
  const header = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$OutputEncoding = [System.Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms | Out-Null",
    "Add-Type -AssemblyName System.Drawing | Out-Null",
    "try {",
    "  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class MaitianWin32 { [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport(\"user32.dll\")] public static extern bool BringWindowToTop(IntPtr hWnd); [DllImport(\"user32.dll\")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab); [DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags); }' -ErrorAction SilentlyContinue | Out-Null",
    "} catch {}",
    "[System.Windows.Forms.Application]::EnableVisualStyles()",
    "$owner = New-Object System.Windows.Forms.Form",
    `$owner.Text = ${psSingleQuote(title)}`,
    "$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None",
    "$owner.Opacity = 0.01",
    "$owner.TopMost = $true",
    "$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen",
    "$owner.Size = New-Object System.Drawing.Size(2, 2)",
    "$owner.ShowInTaskbar = $true",
    "$owner.Show()",
    "try {",
    "  [MaitianWin32]::ShowWindow($owner.Handle, 5) | Out-Null",
    "  [MaitianWin32]::SetWindowPos($owner.Handle, [IntPtr](-1), 0, 0, 0, 0, 0x0003) | Out-Null",
    "  [MaitianWin32]::SwitchToThisWindow($owner.Handle, $true)",
    "  [MaitianWin32]::BringWindowToTop($owner.Handle) | Out-Null",
    "  [MaitianWin32]::SetForegroundWindow($owner.Handle) | Out-Null",
    "} catch {}",
    "$owner.Activate()",
  ];

  if (options.mode === "directory") {
    // 兼容 Windows PowerShell 5.1 (.NET Framework 4.x)：不使用 .NET Core 才引入的 UseDescriptionForTitle
    return [
      ...header,
      "try {",
      "  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog",
      `  $dlg.Description = ${psSingleQuote(title)}`,
      "  $dlg.ShowNewFolderButton = $true",
      ...(initialDir ? [`  $dlg.SelectedPath = ${psSingleQuote(initialDir)}`] : []),
      "  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {",
      "    [Console]::Out.Write($dlg.SelectedPath)",
      "  }",
      "} finally {",
      "  if ($dlg) { $dlg.Dispose() }",
      "  $owner.Close()",
      "  $owner.Dispose()",
      "}",
    ].join("\n");
  }

  const filterStr = buildWindowsFilterString(options.filters);
  return [
    ...header,
    "try {",
    "  $dlg = New-Object System.Windows.Forms.OpenFileDialog",
    `  $dlg.Title = ${psSingleQuote(title)}`,
    `  $dlg.Filter = ${psSingleQuote(filterStr)}`,
    "  $dlg.CheckFileExists = $true",
    "  $dlg.RestoreDirectory = $true",
    "  $dlg.Multiselect = $false",
    ...(initialDir ? [`  $dlg.InitialDirectory = ${psSingleQuote(initialDir)}`] : []),
    "  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {",
    "    [Console]::Out.Write($dlg.FileName)",
    "  }",
    "} finally {",
    "  if ($dlg) { $dlg.Dispose() }",
    "  $owner.Close()",
    "  $owner.Dispose()",
    "}",
  ].join("\n");
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\r|\n|\0/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

let activePicker = false;
let activeChild: ChildProcess | null = null;
let activeCancelled = false;

function terminateChild(child: ChildProcess | null): void {
  if (!child || child.killed) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore kill error
  }
  if (process.platform === "win32" && child.pid) {
    try {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.unref();
    } catch {
      // Ignore taskkill error
    }
  }
}

export function cancelActivePicker(): boolean {
  if (!activePicker) return false;
  activeCancelled = true;
  terminateChild(activeChild);
  return true;
}

function runWindowsPowerShellPicker(
  encoded: string,
  signal?: AbortSignal,
): Promise<{ stdout: string; cancelled: boolean }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve({ stdout: "", cancelled: true });
      return;
    }
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-STA", "-EncodedCommand", encoded],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    activeChild = child;
    let stdout = "";
    let stderr = "";
    let settled = false;
    let aborted = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (activeChild === child) activeChild = null;
      fn();
    };

    const onAbort = () => {
      aborted = true;
      terminateChild(child);
      finish(() => resolve({ stdout: "", cancelled: true }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      aborted = true;
      terminateChild(child);
      finish(() => resolve({ stdout: "", cancelled: true }));
    }, 120_000);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length < 1024 * 1024) stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      if (stderr.length < 1024 * 1024) stderr += chunk;
    });
    child.once("error", (err) => {
      finish(() => reject(err));
    });
    child.once("close", (code) => {
      finish(() => {
        if (aborted || activeCancelled) {
          resolve({ stdout: "", cancelled: true });
          return;
        }
        if (code && code !== 0 && !stdout.trim()) {
          const err = new Error(`powershell exited with code ${code}`) as Error & {
            stderr?: string;
          };
          err.stderr = stderr;
          reject(err);
          return;
        }
        resolve({ stdout, cancelled: false });
      });
    });
  });
}

export async function pickLocalPath(
  options: PickPathOptions,
): Promise<PickPathResult> {
  if (activePicker) throw new PathPickerBusyError();
  activePicker = true;
  activeCancelled = false;
  try {
    if (process.platform === "win32") {
      const script = buildWindowsPickerScript(options);
      const encoded = Buffer.from(script, "utf16le").toString("base64");
      const { stdout, cancelled } = await runWindowsPowerShellPicker(
        encoded,
        options.signal,
      );
      if (cancelled) return { cancelled: true, path: null };
      const selected = stdout.trim();
      return selected
        ? { cancelled: false, path: selected }
        : { cancelled: true, path: null };
    }

    if (process.platform === "darwin") {
      const title =
        options.title?.trim() ||
        (options.mode === "directory" ? "选择文件夹" : "选择文件");
      const initialDir = resolveInitialDirectory(options.initialPath, options.baseDir);
      const defaultLoc = initialDir
        ? ` default location (POSIX file ${appleScriptString(initialDir)})`
        : "";
      const cmd =
        options.mode === "directory"
          ? `POSIX path of (choose folder with prompt ${appleScriptString(title)}${defaultLoc})`
          : `POSIX path of (choose file with prompt ${appleScriptString(title)}${defaultLoc})`;
      try {
        const { stdout } = await execFileAsync("osascript", ["-e", cmd], {
          timeout: 120_000,
          encoding: "utf8",
          signal: options.signal,
        });
        const selected = stdout.trim().replace(/\/+$/, "") || stdout.trim();
        return selected
          ? { cancelled: false, path: selected }
          : { cancelled: true, path: null };
      } catch (error) {
        const stderr = String((error as { stderr?: string })?.stderr ?? "");
        if (options.signal?.aborted || stderr.includes("-128") || /cancel/i.test(stderr)) {
          return { cancelled: true, path: null };
        }
        throw error;
      }
    }

    if (process.platform === "linux") {
      const title =
        options.title?.trim() ||
        (options.mode === "directory" ? "选择文件夹" : "选择文件");
      const initialDir = resolveInitialDirectory(options.initialPath, options.baseDir);
      const args = [
        "--file-selection",
        `--title=${title}`,
        ...(options.mode === "directory" ? ["--directory"] : []),
        ...(initialDir ? [`--filename=${initialDir}/`] : []),
      ];
      try {
        const { stdout } = await execFileAsync("zenity", args, {
          timeout: 120_000,
          encoding: "utf8",
          signal: options.signal,
        });
        const selected = stdout.trim();
        return selected
          ? { cancelled: false, path: selected }
          : { cancelled: true, path: null };
      } catch (error) {
        const err = error as { code?: number | string };
        if (options.signal?.aborted || err.code === 1) {
          return { cancelled: true, path: null };
        }
        if (err.code === "ENOENT") {
          throw new PathPickerUnsupportedError(
            "当前 Linux 环境未安装 zenity，无法打开图形选择窗口",
          );
        }
        throw error;
      }
    }

    throw new PathPickerUnsupportedError("当前操作系统暂不支持唤起本地选择窗口");
  } finally {
    activeChild = null;
    activePicker = false;
    activeCancelled = false;
  }
}
