#!/bin/zsh
cd -- "${0:A:h}" || exit 1
url=http://127.0.0.1:8765
if /usr/bin/curl -fsS "$url/content.json" >/dev/null 2>&1; then
  /usr/bin/open "$url"
  exit
fi
HF_HUB_OFFLINE=1 ./engine/venv/bin/python ./server.py &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null' EXIT
for attempt in {1..100}; do
  if /usr/bin/curl -fsS "$url/" >/dev/null 2>&1; then
    /usr/bin/open "$url"
    wait "$server_pid"
    exit
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
  sleep 0.1
done
echo "本地练习启动失败。请查看上方信息。"
read -r "?按回车关闭窗口"
