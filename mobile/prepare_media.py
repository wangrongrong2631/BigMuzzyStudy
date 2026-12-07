"""Make the bundled, phone-sized copies of all original course media."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import os
import re
import subprocess
import sys

project = Path(__file__).resolve().parents[1]
build = project / "mobile/.build/media"
source = project / "【8】Big Muzzy 玛泽的故事"
ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
audio_root = "05、音频中文+英文版2个版本"
folders = {
    "video": ("01、英文版动画（新版12集全）", 12),
    "vocabulary-video": ("02、英文版词汇动画（新版28集全）", 28),
    "cn-video": ("03、中文版动画（12集全）", 12),
    "cn-vocabulary-video": ("04、中文词汇动画（28集全）", 28),
    "audio": (f"{audio_root}/英文动画12", 12),
    "vocabulary": (f"{audio_root}/英文词汇28", 28),
    "cn-audio": (f"{audio_root}/中文版12", 12),
    "cn-vocabulary": (f"{audio_root}/中文词汇28", 28),
}


def encode(job):
    original, destination = job
    if destination.exists() and destination.stat().st_size:
        return destination
    destination.parent.mkdir(parents=True, exist_ok=True)
    pending = destination.with_suffix(".tmp" + destination.suffix)
    command = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(original)]
    if destination.suffix == ".mp4":
        command += [
            "-map", "0:v:0", "-map", "0:a:0", "-sn", "-dn",
            "-vf", "scale='min(640,iw)':-2:flags=fast_bilinear,fps=24,setsar=1",
            "-c:v", "h264_videotoolbox", "-allow_sw", "1", "-pix_fmt", "yuv420p",
            "-profile:v", "main", "-b:v", "235k", "-maxrate", "385k", "-bufsize", "770k",
            "-c:a", "aac", "-ac", "1", "-ar", "32000", "-b:a", "48k",
            "-movflags", "+faststart",
        ]
    else:
        command += ["-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-ac", "1", "-ar", "32000", "-b:a", "48k"]
    subprocess.run([*command, str(pending)], check=True)
    pending.replace(destination)
    return destination


def main():
    jobs = []
    for target, (folder, count) in folders.items():
        extension = ".mp4" if "video" in target else ".mp3"
        files = sorted((source / folder).glob(f"*{extension}"))
        ids = [int(p.name[:2]) for p in files if re.match(r"\d{2}", p.name)]
        if ids != list(range(1, count + 1)):
            raise SystemExit(f"{folder}: expected {count} numbered files, found {ids}")
        jobs.extend((p, build / target / f"{i:02}{extension}") for p, i in zip(files, ids))
    jobs.sort(key=lambda job: job[0].stat().st_size, reverse=True)
    with ThreadPoolExecutor(max_workers=int(os.environ.get("MEDIA_WORKERS", "4"))) as workers:
        futures = [workers.submit(encode, task) for task in jobs]
        paths = []
        for number, future in enumerate(as_completed(futures), 1):
            path = future.result()
            paths.append(path)
            print(f"{number}/{len(jobs)} {path.parent.name}/{path.name}", flush=True)
    print(f"All {len(paths)} media files: {sum(p.stat().st_size for p in paths) / 2**30:.2f} GiB", flush=True)


if __name__ == "__main__":
    main()
