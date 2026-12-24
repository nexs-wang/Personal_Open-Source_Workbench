#!/bin/bash
# macOS 真机性能测量：冷启动耗时、空闲内存（主进程+WebView）、空闲 CPU。
# 用法：bash scripts/measure-macos.sh "/Applications/个人工作台.app"
set -euo pipefail
APP="${1:-/Applications/个人工作台.app}"
BIN="$APP/Contents/MacOS/personal-workbench"
[ -x "$BIN" ] || { echo "找不到可执行文件: $BIN"; exit 1; }
pkill -f "personal-workbench" 2>/dev/null || true
sleep 1
START=$(python3 -c 'import time; print(time.time())')
open "$APP"
for i in $(seq 1 50); do pgrep -f "personal-workbench" >/dev/null && break; sleep 0.1; done
END=$(python3 -c 'import time; print(time.time())')
echo "进程启动耗时(至进程出现，非界面可操作): $(python3 -c "print(f'{$END-$START:.2f}s')")"
echo "等待 10 秒进入空闲…"; sleep 10
echo "== 应用相关进程（RSS / CPU%）=="
ps -axo pid,rss,%cpu,comm | grep -iE "personal-workbench|WebKit" | grep -v grep || true
TOTAL_KB=$(ps -axo rss,comm | grep -iE "personal-workbench" | awk '{s+=$1} END {print s+0}')
echo "主进程 RSS 合计: $((TOTAL_KB/1024)) MiB（WebView 进程见上表，手动相加）"
echo "空闲 CPU：观察上表 %cpu，并用活动监视器复核 1 分钟平均值。"
