#!/bin/zsh
# 麦田安装为 macOS 常驻服务（launchd）：跑新服务端 + 网页大屏。
#   scripts/install-launchd.sh            安装常驻服务
#   scripts/install-launchd.sh --uninstall
# 服务名前缀默认 com.maitian，可用 MAITIAN_LABEL 改。
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node)
PREFIX=${MAITIAN_LABEL:-com.maitian}
AGENTS=~/Library/LaunchAgents
UID_=$(id -u)
mkdir -p "$ROOT/data" "$AGENTS"

plist() {   # $1 label  $2 脚本  $3 参数  $4 日志
  cat > "$AGENTS/$1.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$ROOT/$2</string>${3:+<string>$3</string>}</array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>$ROOT/data/$4</string><key>StandardErrorPath</key><string>$ROOT/data/$4</string>
</dict></plist>
EOF
  launchctl bootout "gui/$UID_/$1" 2>/dev/null || true
  launchctl bootstrap "gui/$UID_" "$AGENTS/$1.plist"
  echo "已安装 $1，日志 data/$4"
}

if [[ "$1" == "--uninstall" ]]; then
  for l in "$PREFIX.daemon" "$PREFIX.tunnel"; do launchctl bootout "gui/$UID_/$l" 2>/dev/null && echo "已卸载 $l"; rm -f "$AGENTS/$l.plist"; done
  exit 0
fi

[[ -f "$ROOT/apps/server/dist/index.js" ]] || { echo "先运行 pnpm install && pnpm build"; exit 1; }
plist "$PREFIX.daemon" apps/server/dist/index.js "" daemon.log
[[ "$1" == "--tunnel" ]] && echo "新版不再内置 tunnel；需要外网访问请用 cloudflared 转发 8790。"
echo "已装常驻服务：launchctl kickstart -k gui/$UID_/$PREFIX.daemon"
