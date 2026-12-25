"""faster-whisper (CTranslate2) backend."""

from __future__ import annotations

import os
import sys
import sysconfig
import threading
from pathlib import Path

import numpy as np

from .base import AsrResult, AsrUnavailableError, normalize_language
from .hallucinations import is_probable_hallucination

ALIASES = {
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
    "large-v3": "Systran/faster-whisper-large-v3",
    "large-v2": "Systran/faster-whisper-large-v2",
    "medium": "Systran/faster-whisper-medium",
    "small": "Systran/faster-whisper-small",
    "base": "Systran/faster-whisper-base",
    "tiny": "Systran/faster-whisper-tiny",
}


def _add_windows_dll_dirs() -> None:
    if os.name != "nt" or not hasattr(os, "add_dll_directory"):
        return
    try:
        site = Path(sysconfig.get_paths()["purelib"])
    except Exception:
        return
    candidates: list[Path] = []
    nvidia = site / "nvidia"
    if nvidia.exists():
        candidates.extend(p for p in nvidia.glob("*/bin") if p.is_dir())
    torch_lib = site / "torch" / "lib"
    if torch_lib.is_dir():
        candidates.append(torch_lib)
    for path in candidates:
        try:
            os.add_dll_directory(str(path))
            os.environ["PATH"] = str(path) + os.pathsep + os.environ.get("PATH", "")
        except Exception:
            pass


class FasterWhisperEngine:
    def __init__(self, model: str, *, device: str = "cuda", terms: list[str] | None = None, context_text: str = ""):
        self.model_name = ALIASES.get(model.strip(), model.strip())
        if not self.model_name:
            raise AsrUnavailableError("Chưa cấu hình model faster-whisper.")
        self.device = device
        self.compute_type = "float16" if device == "cuda" else "int8"
        self.initial_prompt = self._build_prompt(terms or [], context_text)
        self._model = None
        self._lock = threading.Lock()

    @staticmethod
    def _build_prompt(terms: list[str], context_text: str) -> str | None:
        parts: list[str] = []
        if context_text.strip():
            parts.append(context_text.strip()[:400])
        if terms:
            parts.append("Thuật ngữ: " + ", ".join(terms[:60]) + ".")
        prompt = " ".join(parts).strip()
        return prompt[:800] if prompt else None

    def _load(self):
        if self._model is not None:
            return self._model
        _add_windows_dll_dirs()
        try:
            from faster_whisper import WhisperModel
        except Exception as exc:  # pragma: no cover - optional dependency
            raise AsrUnavailableError(
                "Chưa cài faster-whisper. Hãy cài engine local kèm backend faster-whisper trong Cài đặt."
            ) from exc
        try:
            self._model = WhisperModel(self.model_name, device=self.device, compute_type=self.compute_type)
        except Exception as exc:
            if self.device == "cuda":
                print(f"[vnote-local] CUDA không khả dụng cho faster-whisper ({exc}); chuyển sang CPU int8.", file=sys.stderr, flush=True)
                self.device = "cpu"
                self.compute_type = "int8"
                try:
                    self._model = WhisperModel(self.model_name, device="cpu", compute_type="int8")
                except Exception as exc2:
                    raise AsrUnavailableError(
                        f"Không nạp được model faster-whisper “{self.model_name}”: {exc2}. "
                        "Kiểm tra model có đúng định dạng CTranslate2 (repo HF hoặc thư mục local) và đã tải chưa."
                    ) from exc2
            else:
                raise AsrUnavailableError(
                    f"Không nạp được model faster-whisper “{self.model_name}”: {exc}. "
                    "Kiểm tra tên model/đường dẫn và kết nối mạng (lần đầu sẽ tải model)."
                ) from exc
        return self._model

    def transcribe(self, audio: np.ndarray, *, final: bool = False, language: str | None = None) -> AsrResult:
        if audio.size == 0:
            return AsrResult("", None)
        lang = normalize_language(language)
        with self._lock:
            model = self._load()
            kwargs = dict(
                beam_size=3 if final else 1,
                # Silero VAD (bundled with faster-whisper) drops noise/silence before decoding; without it
                # Whisper hallucinates stock phrases such as "Hãy subscribe cho kênh Ghiền Mì Gõ…" on silence.
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 300, "speech_pad_ms": 120},
                condition_on_previous_text=False,
                without_timestamps=True,
                initial_prompt=self.initial_prompt,
                # Whisper must transcribe (not translate) and, when a channel language is locked,
                # must not auto-detect it per short segment (Chinese was misdetected as Vietnamese).
                task="transcribe",
                no_speech_threshold=0.6,
                log_prob_threshold=-1.0,
                compression_ratio_threshold=2.4,
            )
            try:
                try:
                    segments, info = model.transcribe(audio.astype(np.float32, copy=False), language=lang or None, **kwargs)
                except ValueError:
                    if not lang:
                        raise
                    segments, info = model.transcribe(audio.astype(np.float32, copy=False), language=None, **kwargs)
                parts: list[str] = []
                for seg in segments:
                    seg_text = (getattr(seg, "text", "") or "").strip()
                    if not seg_text:
                        continue
                    no_speech = getattr(seg, "no_speech_prob", None)
                    avg_logprob = getattr(seg, "avg_logprob", None)
                    if (
                        isinstance(no_speech, (int, float))
                        and isinstance(avg_logprob, (int, float))
                        and no_speech >= 0.6
                        and avg_logprob <= -1.0
                    ):
                        continue
                    if is_probable_hallucination(seg_text, no_speech_prob=no_speech, avg_logprob=avg_logprob):
                        continue
                    parts.append(seg_text)
                text = " ".join(parts).strip()
            except Exception as exc:
                raise AsrUnavailableError(f"Lỗi nhận dạng faster-whisper: {exc}") from exc
        detected = normalize_language(getattr(info, "language", None)) or lang
        return AsrResult(text=text, language=detected)
