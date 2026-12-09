﻿param(
  [switch]$Uninstall,
  [switch]$StartNow,
  [string]$NodePath,
  [int]$Port = 0
)

$ErrorActionPreference = 'Stop'

$userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$taskName = "MaitianDaemon-$userSid"
$taskPath = '\'

if ($Uninstall) {
  $existing = Get-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction SilentlyContinue
  if ($existing) {
    if ($existing.State -eq 'Running') {
      Stop-ScheduledTask -TaskName $taskName -TaskPath $taskPath -ErrorAction SilentlyContinue
    }
    Unregister-ScheduledTask -TaskName $taskName -TaskPath $taskPath -Confirm:$false
  }
  Write-Host '已关闭 Windows 登录自启。'
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$entry = Join-Path $root 'apps\server\dist\index.js'
if (-not (Test-Path $entry)) {
  throw "未找到 $entry。请先在仓库目录运行 pnpm install && pnpm build。"
}

if ([string]::IsNullOrWhiteSpace($NodePath)) {
  $cmd = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd) { throw '未找到 node.exe，请先安装 Node.js 22.5+ 或通过 -NodePath 指定。' }
  $NodePath = $cmd.Source
}
if (-not (Test-Path $NodePath)) {
  throw "指定的 Node 路径不存在：$NodePath"
}
$node = (Resolve-Path $NodePath).Path
$logPath = Join-Path $root 'data\daemon.log'

function Read-PortFromEnv([string]$RepoRoot) {
  $envFile = Join-Path $RepoRoot '.env'
  if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile -ErrorAction SilentlyContinue) {
      if ($line -match '^\s*PORT\s*=\s*(\d+)\s*$') {
        $parsed = [int]$Matches[1]
        if ($parsed -gt 0 -and $parsed -le 65535) { return $parsed }
      }
    }
  }
  if ($env:PORT -and ($env:PORT -match '^\d+$')) {
    $parsed = [int]$env:PORT
    if ($parsed -gt 0 -and $parsed -le 65535) { return $parsed }
  }
  return 8790
}

function Test-TcpListener([int]$ListenPort) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $async = $client.BeginConnect('127.0.0.1', $ListenPort, $null, $null)
    if ($async.AsyncWaitHandle.WaitOne(150, $false)) {
      $client.EndConnect($async)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

$listenPort = if ($Port -gt 0) { $Port } else { Read-PortFromEnv $root }

$action = New-ScheduledTaskAction `
  -Execute $node `
  -Argument '--import ./scripts/windows/daemon-log.mjs apps/server/dist/index.js' `
  -WorkingDirectory $root

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userSid
$principal = New-ScheduledTaskPrincipal -UserId $userSid -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName $taskName `
  -TaskPath $taskPath `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description '启动麦田发布中控' `
  -Force | Out-Null

Write-Host "已开启 Windows 登录自启（任务名：$taskName）。日志：$logPath"

if ($StartNow) {
  if (Test-TcpListener $listenPort) {
    Write-Host "端口 $listenPort 已有进程监听，跳过本次启动。"
    exit 0
  }
  try {
    Start-ScheduledTask -TaskName $taskName -TaskPath $taskPath
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Milliseconds 250
      if (Test-TcpListener $listenPort) { $ready = $true; break }
    }
    if ($ready) {
      Write-Host "麦田已启动：http://127.0.0.1:$listenPort/"
    } else {
      Write-Warning "已注册任务 $taskName，但 15 秒内未检测到 127.0.0.1:$listenPort 监听，请查看日志：$logPath"
    }
  } catch {
    Write-Warning "已注册任务 $taskName，但立即启动失败：$($_.Exception.Message)。请查看日志：$logPath"
  }
}
