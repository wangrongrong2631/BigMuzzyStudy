#!/bin/zsh
cd -- "${0:A:h}" || exit 1
HF_HUB_OFFLINE=1 ./engine/venv/bin/python ./mobile.py
result=$?
if (( result != 0 )); then
  read -r '?按回车关闭窗口'
fi
exit "$result"
