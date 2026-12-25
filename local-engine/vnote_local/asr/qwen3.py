"""Qwen3-ASR backends: transformers (Windows/WSL chunked) and vLLM (WSL streaming)."""

from __future__ import annotations

import sys
import threading
from typing import Any

import numpy as np

from .base import AsrResult, AsrUnavailableError, normalize_language

# Qwen3-ASR expects English language names (not ISO codes) in its transcribe() argument.
_QWEN_LANGUAGE_NAMES = {
    "vi": "Vietnamese", "en": "English", "zh": "Chinese", "ja": "Japanese", "ko": "Korean",
    "fr": "French", "de": "German", "es": "Spanish", "pt": "Portuguese", "it": "Italian",
    "ru": "Russian", "th": "Thai", "id": "Indonesian", "ms": "Malay", "hi": "Hindi",
    "ar": "Arabic", "tr": "Turkish", "nl": "Dutch", "pl": "Polish", "uk": "Ukrainian", "sv": "Swedish",
}


def _patch_dl_dirs() -> None:
    try:
        import torch  # noqa: F401
    except Exception:
        pass


class Qwen3TransformersEngine:
    def __init__(self, model: str, *, device: str = "cuda"):
        self.model_name = (model or "Qwen/Qwen3-ASR-1.7B").strip()
        self.device = device
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        if self._model is not None:
            return self._model
        _patch_dl_dirs()
        try:
            import torch
            from qwen_asr import Qwen3ASRModel
        except Exception as exc:  # pragma: no cover - optional dependency
            raise AsrUnavailableError(
                "Chưa cài qwen-asr/torch. Hãy cài engine local kèm backend Qwen3-ASR trong Cài đặt."
            ) from exc
        attempts = [("cuda:0", torch.bfloat16), ("cpu", torch.float32)] if self.device == "cuda" else [("cpu", torch.float32)]
        last_exc: Exception | None = None
        for device_map, dtype in attempts:
            try:
                self._model = Qwen3ASRModel.from_pretrained(
                    self.model_name,
                    dtype=dtype,
                    device_map=device_map,
                    max_inference_batch_size=1,
                    max_new_tokens=256,
                )
                if device_map == "cpu" and self.device == "cuda":
                    print("[vnote-local] CUDA không khả dụng cho Qwen3-ASR; chuyển sang CPU.", file=sys.stderr, flush=True)
                return self._model
            except Exception as exc:
                last_exc = exc
                continue
        raise AsrUnavailableError(
            f"Không nạp được model Qwen3-ASR “{self.model_name}”: {last_exc}. "
            "Kiểm tra tên model/đường dẫn và kết nối mạng (lần đầu sẽ tải model)."
        )

    def transcribe(self, audio: np.ndarray, *, final: bool = False, language: str | None = None) -> AsrResult:
        if audio.size == 0:
            return AsrResult("", None)
        lang = normalize_language(language)
        lang_name = _QWEN_LANGUAGE_NAMES.get(lang or "")
        with self._lock:
            model = self._load()
            try:
                try:
                    results = model.transcribe(audio=(audio.astype(np.float32, copy=False), 16000), language=lang_name)
                except Exception:
                    if not lang_name:
                        raise
                    results = model.transcribe(audio=(audio.astype(np.float32, copy=False), 16000), language=None)
            except Exception as exc:
                raise AsrUnavailableError(f"Lỗi nhận dạng Qwen3-ASR: {exc}") from exc
        if not results:
            return AsrResult("", lang)
        r = results[0]
        return AsrResult(
            text=str(getattr(r, "text", "") or "").strip(),
            language=normalize_language(getattr(r, "language", None)) or lang,
        )


def _vllm_failure_hint(message: str) -> str:
    low = (message or "").lower()
    if any(k in low for k in ("c compiler", "python.h", "cuda_utils", "nvcc", "inductor")):
        return (
            "vLLM/Triton cần trình biên dịch C và header Python trong WSL. "
            "Chạy một lần trong WSL Ubuntu: sudo apt-get update && sudo apt-get install -y gcc python3-dev "
            "rồi bấm Bắt đầu lại."
        )
    if any(k in low for k in ("no available memory", "kv cache", "out of memory", "gpu_memory_utilization")):
        return (
            "Không đủ VRAM cho Qwen3-ASR (vLLM). Hãy đóng bớt ứng dụng dùng GPU, dùng model Qwen3-ASR 0.6B, "
            "hoặc chuyển bộ dịch sang Cloud để giải phóng VRAM."
        )
    return ""


class Qwen3VllmStreamingEngine:
    """True streaming Qwen3-ASR using the vLLM backend (Linux/WSL)."""

    supports_streaming = True

    def __init__(self, model: str):
        self.model_name = (model or "Qwen/Qwen3-ASR-1.7B").strip()
        self._model: Any = None
        self._lock = threading.Lock()

    def _load(self):
        if self._model is not None:
            return self._model
        try:
            from qwen_asr import Qwen3ASRModel
        except Exception as exc:  # pragma: no cover - optional dependency
            raise AsrUnavailableError(
                "Chưa cài qwen-asr[vllm]. Hãy cài lại engine Qwen3-ASR trong WSL kèm backend vLLM."
            ) from exc
        try:
            self._model = Qwen3ASRModel.LLM(
                model=self.model_name,
                gpu_memory_utilization=0.55,
                max_model_len=4096,
                max_new_tokens=32,
                # WSL has the CUDA runtime but not the nvcc compiler. vLLM's default V1 mode (3)
                # runs torch.compile/Inductor, which invokes `nvcc --version` and fails with
                # PermissionError. Mode 0 + eager runs the model without torch.compile.
                enforce_eager=True,
                compilation_config={"mode": 0},
            )
        except Exception as exc:
            detail = str(exc)
            hint = _vllm_failure_hint(detail)
            message = hint or f"Không nạp được Qwen3-ASR (vLLM) “{self.model_name}”."
            tail = detail.strip().splitlines()[-1] if detail.strip() else ""
            if tail and hint:
                message = f"{message} Chi tiết: {tail[:300]}"
            raise AsrUnavailableError(message) from exc
        return self._model

    def new_stream_state(self, *, language: str | None = None, context: str = "") -> Any:
        lang = normalize_language(language)
        lang_name = _QWEN_LANGUAGE_NAMES.get(lang or "")
        with self._lock:
            model = self._load()
            try:
                return model.init_streaming_state(
                    context=(context or "")[:400],
                    language=lang_name,
                    unfixed_chunk_num=2,
                    unfixed_token_num=5,
                    chunk_size_sec=2.0,
                )
            except Exception:
                if not lang_name:
                    raise
                # Some Qwen3-ASR builds may reject a forced language; fall back to auto-detect.
                return model.init_streaming_state(
                    context=(context or "")[:400],
                    unfixed_chunk_num=2,
                    unfixed_token_num=5,
                    chunk_size_sec=2.0,
                )

    def stream_push(self, state: Any, audio: np.ndarray) -> AsrResult:
        if audio.size == 0:
            return AsrResult(str(getattr(state, "text", "") or "").strip(), normalize_language(getattr(state, "language", None)))
        with self._lock:
            model = self._load()
            model.streaming_transcribe(audio.astype(np.float32, copy=False), state)
        return AsrResult(text=str(getattr(state, "text", "") or "").strip(), language=normalize_language(getattr(state, "language", None)))

    def stream_finish(self, state: Any) -> AsrResult:
        with self._lock:
            model = self._load()
            model.finish_streaming_transcribe(state)
        return AsrResult(text=str(getattr(state, "text", "") or "").strip(), language=normalize_language(getattr(state, "language", None)))
