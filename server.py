from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from threading import Lock
from io import BytesIO
from hmac import compare_digest
from ipaddress import ip_address
import json
import mimetypes
import re

from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio
import numpy as np

PROJECT = Path(__file__).resolve().parent
COURSE_FOLDER = "【8】Big Muzzy 玛泽的故事"
PROJECT_COURSE = PROJECT / COURSE_FOLDER
SOURCE = PROJECT_COURSE if PROJECT_COURSE.is_dir() else Path.home() / "Downloads" / COURSE_FOLDER
PORT = 8765
ORIGIN = f"http://127.0.0.1:{PORT}"
MAX_AUDIO = 3 * 1024 * 1024
lock = Lock()
model = None

STATIC = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js",
          "/style.css": "style.css", "/content.json": "content.json", "/lines.json": "lines.json",
          "/vocabulary.json": "vocabulary.json"}
MEDIA = {}
for category, folder, ext in [
    ("audio", "05、音频中文+英文版2个版本/英文动画12", ".mp3"),
    ("vocabulary", "05、音频中文+英文版2个版本/英文词汇28", ".mp3"),
    ("video", "01、英文版动画（新版12集全）", ".mp4"),
]:
    for path in (SOURCE / folder).glob("*" + ext):
        MEDIA[f"/{category}/{path.name[:2]}{ext}"] = path


def recognize(payload):
    global model
    samples = decode_audio(BytesIO(payload), sampling_rate=16000)
    if len(samples) > 18 * 16000:
        raise ValueError("每次最多录 15 秒，请重试。")
    if len(samples) < 0.3 * 16000 or np.max(np.abs(samples)) < 0.008:
        return ""
    with lock:
        if model is None:
            model = WhisperModel(str(PROJECT / "engine/model"), device="cpu",
                                 compute_type="int8", cpu_threads=4, local_files_only=True)
        segments, _ = model.transcribe(
            samples, language="en", beam_size=4, vad_filter=True,
            vad_parameters={"min_speech_duration_ms": 130},
            condition_on_previous_text=False,
        )
        return " ".join(
            s.text.strip() for s in segments
            if s.avg_logprob >= -1.1 and not (s.no_speech_prob > 0.6 and s.avg_logprob < -0.6)
        ).strip()


class Handler(BaseHTTPRequestHandler):
    def headers_for(self, length, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.send_header("Permissions-Policy", "microphone=(self), camera=()")

    def output_json(self, result, status=200):
        response = json.dumps(result, ensure_ascii=False).encode()
        self.headers_for(len(response), "application/json; charset=utf-8", status)
        self.end_headers()
        self.wfile.write(response)

    def request_allowed(self):
        hosts = getattr(self.server, "allowed_hosts", {f"127.0.0.1:{PORT}", f"localhost:{PORT}"})
        network = getattr(self.server, "client_network", None)
        if self.headers.get("Host") not in hosts or (
            network is not None and ip_address(self.client_address[0]) not in network
        ):
            self.send_error(403)
            return False
        token = getattr(self.server, "auth_token", None)
        if token is not None:
            authorization = self.headers.get("Authorization", "").split()
            if not (len(authorization) == 2 and authorization[0].lower() == "basic"
                    and compare_digest(authorization[1].encode(), token)):
                self.send_response(401)
                self.send_header("WWW-Authenticate", 'Basic realm="Big Muzzy Home"')
                self.send_header("Content-Length", "0")
                self.end_headers()
                return False
        return True

    def do_POST(self):
        if not self.request_allowed():
            return
        origins = getattr(self.server, "allowed_origins", {ORIGIN, f"http://localhost:{PORT}"})
        if self.headers.get("Origin") not in (None, *origins):
            self.send_error(403)
            return
        if self.path != "/transcribe":
            self.send_error(404)
            return
        if not self.headers.get("Content-Type", "").startswith(("audio/", "video/webm", "video/mp4", "application/ogg")):
            self.send_error(415)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_AUDIO:
            self.send_error(413)
            return
        try:
            transcript = recognize(self.rfile.read(length))
            self.output_json({"text": transcript})
        except ValueError as error:
            self.output_json({"error": str(error)}, 422)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:
            print(f"Recognition failed: {type(error).__name__}: {error}", flush=True)
            self.output_json({"error": "识别暂时失败，请重新录音。"}, 500)

    def do_HEAD(self):
        self.serve(send_body=False)

    def do_GET(self):
        self.serve(send_body=True)

    def serve(self, *, send_body):
        if not self.request_allowed():
            return
        route = unquote(urlsplit(self.path).path)
        file = MEDIA.get(route)
        media_route = route in MEDIA
        if route in STATIC:
            file = PROJECT / STATIC[route]
        elif re.fullmatch(r"/dictation/[0-9]{2}/[0-9]{3}\.wav", route):
            file = PROJECT / "assets" / route.lstrip("/")
            media_route = True
        elif re.fullmatch(r"/assets/[a-zA-Z0-9-]+\.(?:jpg|webp|png)", route):
            file = PROJECT / route.lstrip("/")
        if file is None or not file.is_file():
            self.send_error(404)
            return
        size = file.stat().st_size
        start, end = 0, size - 1
        range_header = self.headers.get("Range") if media_route else None
        if range_header:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header)
            if match and match.group(1):
                start = int(match.group(1))
                if match.group(2):
                    end = min(end, int(match.group(2)))
            elif match and match.group(2) and int(match.group(2)) > 0:
                start = max(0, size - int(match.group(2)))
            else:
                start = size
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        length = end - start + 1
        content_type = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        self.headers_for(length, content_type, 206 if range_header else 200)
        if media_route:
            self.send_header("Accept-Ranges", "bytes")
        if range_header:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if not send_body:
            return
        try:
            with file.open("rb") as stream:
                stream.seek(start)
                while length:
                    chunk = stream.read(min(65536, length))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    length -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        print(f"Big Muzzy 本地练习已启动\n{ORIGIN}\n关闭此终端可停止服务。", flush=True)
        server.serve_forever()
