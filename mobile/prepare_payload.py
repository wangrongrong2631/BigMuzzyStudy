"""Assemble the same self-contained web payload for both mobile apps."""
from pathlib import Path
import json
import os
import shutil
import sys

project = Path(__file__).resolve().parents[1]
mobile = project / "mobile"
build = mobile / ".build"
sample = "--sample" in sys.argv
target = build / "course"
media_folders = {
    "video": 12, "audio": 12, "vocabulary-video": 28, "vocabulary": 28,
    "cn-video": 12, "cn-audio": 12, "cn-vocabulary-video": 28, "cn-vocabulary": 28,
}


def link(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.unlink(missing_ok=True)
    os.link(source, destination)


if not (build / "runtime/speech/models/english/onnx/decoder_model_merged_quantized.onnx").is_file():
    raise SystemExit("Missing mobile speech runtime; see mobile/README.md.")
target.mkdir(parents=True, exist_ok=True)
files = ["app.js", "style.css", "content.json", "lines.json", "vocabulary.json"]
for file in files:
    link(project / file, target / file)
for file in (project / "assets").rglob("*"):
    if file.is_file() and file.suffix.lower() in {".jpg", ".png", ".webp", ".wav"}:
        link(file, target / file.relative_to(project))
for file in (build / "runtime").rglob("*"):
    if file.is_file() and not file.name.endswith(".download"):
        link(file, target / file.relative_to(build / "runtime"))
for file in (mobile / "web").iterdir():
    if file.is_file():
        link(file, target / file.name)

count = 0
for folder, maximum in media_folders.items():
    inputs = sorted((build / "media" / folder).glob("*.mp[34]"))
    inputs = [p for p in inputs if len(p.stem) == 2 and p.stem.isdecimal()]
    if not sample and len(inputs) != maximum:
        raise SystemExit(f"Media {folder}: found {len(inputs)} of {maximum}")
    for file in inputs[:1] if sample else inputs:
        link(file, target / folder / file.name)
        count += 1
if not sample:
    assert count == 160
html = (project / "index.html").read_text()
html = html.replace('<script src="/app.js" defer></script>', '''<link rel="stylesheet" href="/mobile.css">
  <script src="/speech-client.js" defer></script>
  <script src="/app.js" defer></script>
  <script src="/media-library.js" defer></script>''')
html = html.replace('<span class="offline"><i aria-hidden="true"></i>离线练习</span>',
    '<button id="open-offline-library" class="watch offline-library-button" type="button">离线影音</button>')
html = html.replace("</body>", '''  <dialog id="offline-library" aria-labelledby="library-title">
    <div class="dialog-bar"><h2 id="library-title">离线影音</h2>
      <form method="dialog"><button type="submit" class="plain">关闭</button></form></div>
    <div class="library-picker"><label>课程<select id="library-collection"></select></label>
      <label>剧集<select id="library-number"></select></label></div>
    <video controls playsinline preload="metadata" hidden></video>
    <audio controls preload="metadata" hidden></audio>
    <button class="primary" type="button" data-play>播放</button>
  </dialog>
</body>''')
(target / "index.html").write_text(html)
(target / "package.json").write_text(json.dumps({"media": count, "sample": sample}))
print(f"Prepared course payload with {count} files.")
