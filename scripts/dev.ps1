# 麦田开发环境一键启动（Windows / PowerShell）
#
# 用法：
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dev.ps1 -Install
#
# 在 VS Code 里直接运行任务「麦田：一键启动开发环境」即可，不需要手敲命令。

param(
  [switch]$Install
)

$ErrorActionPreference = "Stop"

# Windows PowerShell 5.1 默认按本地代码页输出，VSCode 终端按 UTF-8 解码，
# 这里显式切到 UTF-8，避免中文提示变成乱码。
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {
  # 某些宿主不允许改编码，保持默认即可。
}

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Info([string]$Message) {
  Write-Host "  $Message" -ForegroundColor DarkGray
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "未找到 Node.js，请先安装 Node.js 22.5+。"
}

$versionText = (& node -v).TrimStart("v")
$parts = $versionText.Split(".")
if ([int]$parts[0] -lt 22 -or ([int]$parts[0] -eq 22 -and [int]$parts[1] -lt 5)) {
  throw "Node.js $versionText 太旧，需要 22.5+。"
}

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  throw "未找到 pnpm。可先运行 corepack enable，或 npm i -g pnpm 后重试。"
}

if ($Install -or -not (Test-Path (Join-Path $Root "node_modules"))) {
  Write-Host "安装依赖..." -ForegroundColor Cyan
  & pnpm install
  if ($LASTEXITCODE -ne 0) {
    throw "pnpm install 失败。"
  }
}

function Test-Listening([int]$Port) {
  try {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop)
  } catch {
    return $false
  }
}

$apiUp = Test-Listening 8790
$webUp = Test-Listening 5173

if ($apiUp -and $webUp) {
  Write-Host "麦田已经在运行：" -ForegroundColor Yellow
  Info "Web  http://127.0.0.1:5173/"
  Info "API  http://127.0.0.1:8790/api/health"
  exit 0
}

if ($apiUp -or $webUp) {
  $busy = if ($apiUp) { "8790（API）" } else { "5173（Web）" }
  throw "端口 $busy 已被占用，但另一个端口没有服务。请先关闭占用进程，或运行 pnpm dev 查看具体错误。"
}

Write-Host "启动麦田开发环境..." -ForegroundColor Cyan
Info "Web  http://127.0.0.1:5173/"
Info "API  http://127.0.0.1:8790/api/health"
Info "按 Ctrl+C 停止。"

& pnpm dev
exit $LASTEXITCODE
