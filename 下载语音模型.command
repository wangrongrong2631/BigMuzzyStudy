#!/bin/zsh
set -eu
cd -- "${0:A:h}"

model_dir=engine/model
files=(model.bin config.json tokenizer.json vocabulary.txt)
complete=true
for file in "${files[@]}"; do
  if [[ ! -s "$model_dir/$file" ]]; then complete=false; fi
done
if $complete; then
  print '语音模型已安装。'
  exit 0
fi

archive_url=https://github.com/wangrongrong2631/BigMuzzyStudy/releases/download/speech-model-base-en/faster-whisper-base-en.tar.gz
archive_sha256=0e51c4314908bcbd663477a4243e362914bc9f52b6e933ea8b45f861cb13c07b
mkdir -p engine
download_dir=$(mktemp -d engine/.model-download.XXXXXX)
trap 'find "$download_dir" -depth -delete' EXIT
archive="$download_dir/faster-whisper-base-en.tar.gz"

curl --fail --location --retry 2 --connect-timeout 15 --output "$archive" "$archive_url"
actual=$(shasum -a 256 "$archive")
if [[ "${actual%% *}" != "$archive_sha256" ]]; then
  print -u2 '模型下载文件的校验未通过。请重试。'
  exit 1
fi
tar -xzf "$archive" -C "$download_dir"
if [[ -d "$model_dir" ]]; then
  for file in "${files[@]}" LICENSE SOURCE.txt; do
    mv "$download_dir/model/$file" "$model_dir/$file"
  done
else
  mv "$download_dir/model" "$model_dir"
fi
print '语音模型安装完成。现在可以双击「打开练习.command」。'
