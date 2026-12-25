"""Optional model pre-download helper (Hugging Face cache)."""

from __future__ import annotations

import argparse
import os
import sys

from .asr.faster_whisper import ALIASES


def resolve_repo(backend: str, model: str) -> str:
    if backend == "faster-whisper":
        return ALIASES.get(model.strip(), model.strip())
    return model.strip()


def download_model(backend: str, model: str) -> str:
    repo = resolve_repo(backend, model)
    if not repo:
        raise SystemExit("Missing --model")
    if os.path.isdir(repo):
        print(f"[vnote-local] Dùng thư mục model local: {repo}", flush=True)
        return repo
    if "/" not in repo:
        raise SystemExit(f"Model “{repo}” không phải repo Hugging Face hợp lệ (cần dạng org/name) và không phải thư mục local.")
    try:
        from huggingface_hub import snapshot_download
    except Exception as exc:  # pragma: no cover
        raise SystemExit("Chưa cài huggingface_hub.") from exc
    print(f"[vnote-local] Đang tải model {repo} (lần đầu có thể mất vài phút)…", flush=True)
    path = snapshot_download(repo_id=repo)
    print(f"[vnote-local] Đã tải {repo} → {path}", flush=True)
    return str(path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="VNote local model downloader")
    parser.add_argument("--backend", required=True, choices=["faster-whisper", "qwen3-asr"])
    parser.add_argument("--model", required=True)
    args = parser.parse_args(argv)
    try:
        download_model(args.backend, args.model)
    except SystemExit:
        raise
    except Exception as exc:
        print(f"[vnote-local] Lỗi tải model: {exc}", file=sys.stderr, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
