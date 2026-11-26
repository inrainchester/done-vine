#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js（需要 v18+），请先前往 https://nodejs.org/ 安装。"
  read -r -p "按回车键退出..."
  exit 1
fi
node start.mjs
