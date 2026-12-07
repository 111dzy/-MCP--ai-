#!/bin/bash
# LH_15808 公寓 · 交互漫游 macOS 启动器
cd "$(dirname "$0")/../web"

if command -v python3 >/dev/null 2>&1; then
  open "http://localhost:8000"
  python3 -m http.server 8000
elif command -v python >/dev/null 2>&1; then
  open "http://localhost:8000"
  python -m http.server 8000
else
  echo "未检测到 Python，请安装后重试，或手动在 web 目录启动 HTTP 服务。"
  exit 1
fi
