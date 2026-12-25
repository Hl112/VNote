"""ASR backend factory."""

from __future__ import annotations

import os
from typing import Any

from .base import AsrEngine, AsrResult, AsrUnavailableError, normalize_language


def create_engine(config: dict[str, Any]) -> AsrEngine:
    backend = config.get("backend")
    model = str(config.get("model") or "")
    device = "cuda" if config.get("device") == "cuda" else "cpu"
    qwen_runtime = config.get("qwenRuntime") or os.environ.get("VNOTE_QWEN_BACKEND") or "transformers"
    context = config.get("context") or {}
    terms = [str(t) for t in (context.get("terms") or []) if str(t).strip()]
    context_text = str(context.get("text") or "")

    if backend == "faster-whisper":
        from .faster_whisper import FasterWhisperEngine

        return FasterWhisperEngine(model, device=device, terms=terms, context_text=context_text)
    if backend == "qwen3-asr":
        if qwen_runtime == "vllm":
            from .qwen3 import Qwen3VllmStreamingEngine

            return Qwen3VllmStreamingEngine(model)
        from .qwen3 import Qwen3TransformersEngine

        return Qwen3TransformersEngine(model, device=device)
    raise AsrUnavailableError(f"Backend ASR không được hỗ trợ: {backend}")


__all__ = ["AsrEngine", "AsrResult", "AsrUnavailableError", "create_engine", "normalize_language"]
