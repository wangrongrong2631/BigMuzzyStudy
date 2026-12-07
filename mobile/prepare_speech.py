"""Fetch the pinned browser speech runtime for offline packaging (Mac build time only)."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from pathlib import Path
import subprocess
import tarfile

mobile = Path(__file__).resolve().parent
build = mobile / ".build"
speech = build / "runtime/speech"
model = speech / "models/english"
source = "https://huggingface.co/onnx-community/whisper-base.en/resolve/51eefc0af78b103839eda9e7e4f4186acc6517fe"
model_files = {
    "config.json": None,
    "generation_config.json": None,
    "tokenizer.json": None,
    "tokenizer_config.json": None,
    "preprocessor_config.json": None,
    "README.md": None,
    "onnx/encoder_model_quantized.onnx": "6e8001198c490bbae018c0044f630c2915efb826bad957006ce36152d0ab2a10",
    "onnx/decoder_model_merged_quantized.onnx": "dd4761a3f7add26afda3512abff4706920404c2517e85a9f2ff090b0c0987909",
}
version = "3.8.1"
package = build / f"huggingface-transformers-{version}.tgz"


def verified(path, checksum):
    if not path.is_file() or path.stat().st_size == 0:
        return False
    if checksum is None:
        return True
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest() == checksum


def fetch(url, path, checksum=None):
    if verified(path, checksum):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".download")
    subprocess.run(["curl", "-fsSL", "--retry", "2", "--max-time", "320", url, "-o", str(temporary)], check=True)
    if not verified(temporary, checksum):
        raise RuntimeError(f"Speech file failed verification: {path.name}")
    temporary.replace(path)


if __name__ == "__main__":
    speech.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(6) as pool:
        tasks = [pool.submit(fetch, f"{source}/{name}", model / name, sha) for name, sha in model_files.items()]
        tasks.append(pool.submit(fetch, "https://raw.githubusercontent.com/openai/whisper/main/LICENSE", model / "LICENSE-whisper.txt"))
        tasks.append(pool.submit(fetch, "https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v1.22.0/LICENSE", speech / "LICENSE-onnxruntime.txt"))
        if not package.is_file():
            subprocess.run(["npm", "pack", f"@huggingface/transformers@{version}", "--silent"], cwd=build, check=True)
        with tarfile.open(package, "r:gz") as archive:
            for name, destination in {
                "dist/transformers.min.js": "transformers.mjs",
                "dist/ort-wasm-simd-threaded.jsep.mjs": "ort-wasm-simd-threaded.jsep.mjs",
                "dist/ort-wasm-simd-threaded.jsep.wasm": "ort-wasm-simd-threaded.jsep.wasm",
                "LICENSE": "LICENSE-transformers.txt",
            }.items():
                with archive.extractfile(f"package/{name}") as input_file, (speech / destination).open("wb") as output:
                    import shutil
                    shutil.copyfileobj(input_file, output)
        for task in tasks:
            task.result()
    print(f"Offline speech packaged in {speech}")
