"""Prepare the fixed Apple Silicon model and inference runtime at build time."""
import hashlib
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent.parent
VERSION = "b12925"
ARCHIVE = "3c9422325c45a2edf6e9e31319e9e7dd1332fe49da5de87a913c12e4db6b36f4"
MODEL = "c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515"
LICENSE = "832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e"
JSON_LICENSE = "c0d068392ea65358b798b8c165103560f06e9e3b38c4ab4e2d8810a7b931af86"
REGISTRY = "https://registry.ollama.ai/v2/library/qwen2.5/blobs/sha256:"


def owned_directory(path):
    current = ROOT
    for part in path.relative_to(ROOT).parts:
        if part == "..":
            raise ValueError("Invalid build destination")
        current = current / part
        if current.is_symlink():
            raise ValueError("Unexpected build directory link")
        current.mkdir(exist_ok=True)
    return current


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def download(url, sha, limit):
    cache = owned_directory(ROOT / "artifacts" / "local-model-downloads")
    target = cache / sha
    if target.is_symlink():
        raise ValueError("Unexpected cache link")
    if target.is_file() and target.stat().st_size <= limit and digest(target) == sha:
        return target
    with tempfile.NamedTemporaryFile(dir=cache) as temp:
        subprocess.run(["/usr/bin/curl", "-q", "--fail", "--location", "--silent", "--show-error",
                        "--proto", "=https", "--proto-redir", "=https", "--retry", "2", "--max-time", "600",
                        "--max-filesize", str(limit), "--output", temp.name, url], check=True)
        if digest(Path(temp.name)) != sha:
            raise ValueError("Local model component did not match its pinned SHA-256")
        # An atomic hard link lets the temporary file close normally. Other
        # builds that fetched the same immutable content can reuse this copy.
        if target.exists():
            if digest(target) != sha:
                raise ValueError("Invalid existing component cache: " + str(target))
        else:
            try:
                os.link(temp.name, target)
            except FileExistsError:
                if digest(target) != sha:
                    raise
    return target


def install(source, target, mode):
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        try:
            shutil.copyfileobj(source, tmp)
            os.fchmod(tmp.fileno(), mode)
            os.replace(tmp.name, target)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def prepare(destination):
    directory = owned_directory(destination)
    archive = download(f"https://github.com/ggml-org/llama.cpp/releases/download/{VERSION}/llama-{VERSION}-bin-macos-arm64.tar.gz", ARCHIVE, 24_000_000)
    files = {"llama-completion":"llama-completion", "libllama-completion-impl.dylib":"libllama-completion-impl.dylib", "LICENSE":"llama.cpp-LICENSE.txt"}
    for name in ("ggml", "ggml-base", "ggml-blas", "ggml-cpu", "ggml-metal", "ggml-rpc", "llama", "llama-common"):
        version = "1.1.1" if name.startswith("ggml") else "1.1.0"
        files[f"lib{name}.{version}.dylib"] = f"lib{name}.1.dylib"
    with tarfile.open(archive) as package:
        for source, target in files.items():
            member = package.getmember(f"llama-{VERSION}/{source}")
            if not member.isfile():
                raise ValueError("Expected a regular runtime component")
            with package.extractfile(member) as content:
                install(content, directory / target, 0o755 if target == "llama-completion" else 0o644)
    for source, target in [
        (download(REGISTRY + MODEL, MODEL, 398_000_000), "model.gguf"),
        (download(REGISTRY + LICENSE, LICENSE, 15000), "Qwen2.5-LICENSE.txt"),
        (download(f"https://raw.githubusercontent.com/ggml-org/llama.cpp/{VERSION}/licenses/LICENSE-jsonhpp", JSON_LICENSE, 10000), "jsonhpp-LICENSE.txt"),
    ]:
        with source.open("rb") as content:
            install(content, directory / target, 0o644)


if __name__ == "__main__":
    prepare(Path(sys.argv[1]).absolute())
