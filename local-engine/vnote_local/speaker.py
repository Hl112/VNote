"""On-device speaker diarization helpers: speaker embeddings + online clustering.

A small speaker-embedding ONNX model (run through sherpa-onnx) turns each VAD segment into a
normalized embedding; ``SpeakerTracker`` compares it with known speaker centroids (cosine
similarity) so each utterance gets a stable 1-based speaker id without sending audio anywhere.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import threading
from pathlib import Path
from typing import Callable

import numpy as np

log = logging.getLogger("vnote_local")

DEFAULT_SPEAKER_MODEL = "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx"
SAMPLE_RATE = 16000


def resolve_speaker_model(models_dir: str | None = None, explicit: str | None = None) -> str | None:
    """Finds the speaker-embedding ONNX model: --speaker-model → VNOTE_SPEAKER_MODEL → models dir."""
    candidates: list[Path] = []
    if explicit and str(explicit).strip():
        candidates.append(Path(str(explicit).strip()).expanduser())
    env = os.environ.get("VNOTE_SPEAKER_MODEL", "").strip()
    if env:
        candidates.append(Path(env).expanduser())
    if models_dir and str(models_dir).strip():
        base = Path(str(models_dir).strip()).expanduser()
        # Windows/WSL layout: <root>/models/speaker/<file>; WSL --models-dir is .../models/huggingface.
        for folder in (base / "speaker", base.parent / "speaker"):
            candidates.append(folder / DEFAULT_SPEAKER_MODEL)
            if folder.is_dir():
                try:
                    candidates.extend(sorted(folder.glob("*.onnx")))
                except OSError:
                    pass
    for candidate in candidates:
        try:
            if candidate.is_file():
                return str(candidate)
        except OSError:
            continue
    return None


class SpeakerEmbedder:
    """Lazy wrapper around sherpa_onnx.SpeakerEmbeddingExtractor (optional dependency)."""

    def __init__(self, model_path: str | None):
        self.model_path = model_path or ""
        self._extractor = None
        self._failed = False
        self._lock = threading.Lock()

    def available(self) -> bool:
        """True when the optional library is installed and the model file exists (does not load it)."""
        if self._failed or not self.model_path or not os.path.isfile(self.model_path):
            return False
        try:
            return importlib.util.find_spec("sherpa_onnx") is not None
        except Exception:
            return False

    def _load(self):
        if self._extractor is not None:
            return self._extractor
        if not self.available():
            return None
        try:
            import sherpa_onnx  # type: ignore
        except Exception as exc:  # pragma: no cover - optional dependency
            self._failed = True
            log.warning("[vnote-local] Không import được sherpa_onnx (%s); tắt phân biệt người nói.", exc)
            return None
        try:
            config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
                model=self.model_path, num_threads=1, debug=False, provider="cpu"
            )
            if hasattr(config, "validate") and not config.validate():
                raise ValueError("invalid speaker embedding model config")
            self._extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)
            log.info("[vnote-local] Đã nạp model phân biệt người nói: %s", os.path.basename(self.model_path))
        except Exception as exc:  # pragma: no cover - depends on model file
            self._failed = True
            log.warning("[vnote-local] Không nạp được model phân biệt người nói (%s); tắt tính năng.", exc)
            self._extractor = None
        return self._extractor

    def embed(self, audio: np.ndarray) -> np.ndarray | None:
        if audio is None or getattr(audio, "size", 0) == 0:
            return None
        with self._lock:
            extractor = self._load()
            if extractor is None:
                return None
            try:
                x = np.asarray(audio, dtype=np.float32).reshape(-1)
                stream = extractor.create_stream()
                stream.accept_waveform(sample_rate=SAMPLE_RATE, waveform=x)
                stream.input_finished()
                if hasattr(extractor, "is_ready") and not extractor.is_ready(stream):
                    return None
                raw = extractor.compute(stream)
                emb = np.asarray(raw, dtype=np.float32).reshape(-1)
            except Exception as exc:  # pragma: no cover - runtime dependent
                log.warning("[vnote-local] Lỗi trích embedding giọng nói: %s", exc)
                return None
        norm = float(np.linalg.norm(emb))
        if not np.isfinite(norm) or norm <= 0:
            return None
        return emb / norm


class SpeakerTracker:
    """Online speaker clustering by cosine similarity of normalized speaker embeddings."""

    def __init__(
        self,
        embed: Callable[[np.ndarray], np.ndarray | None],
        *,
        threshold: float = 0.55,
        min_new_speaker_sec: float = 1.0,
        min_match_sec: float = 0.35,
        max_speakers: int = 8,
        sample_rate: int = SAMPLE_RATE,
    ):
        self._embed = embed
        self.threshold = float(threshold)
        self.min_new_speaker_samples = int(min_new_speaker_sec * sample_rate)
        self.min_match_samples = int(min_match_sec * sample_rate)
        self.max_speakers = int(max_speakers)
        self._centroids: list[np.ndarray] = []
        self._weights: list[float] = []

    @property
    def speaker_count(self) -> int:
        return len(self._centroids)

    def reset(self) -> None:
        self._centroids = []
        self._weights = []

    def _best(self, emb: np.ndarray) -> tuple[int | None, float]:
        best_i: int | None = None
        best_sim = -2.0
        for i, centroid in enumerate(self._centroids):
            sim = float(np.dot(centroid, emb))
            if sim > best_sim:
                best_i, best_sim = i, sim
        return best_i, best_sim

    def assign(self, audio: np.ndarray) -> int | None:
        """Labels a finalized segment (1-based speaker id). Creates a new speaker once enough speech is heard."""
        if audio is None or getattr(audio, "size", 0) < max(1, self.min_match_samples // 2):
            return None
        emb = self._embed(audio)
        if emb is None:
            return None
        best_i, best_sim = self._best(emb)
        if best_i is not None and best_sim >= self.threshold:
            weight = self._weights[best_i]
            merged = self._centroids[best_i] * weight + emb
            norm = float(np.linalg.norm(merged))
            if norm > 0:
                self._centroids[best_i] = merged / norm
            self._weights[best_i] = weight + 1.0
            return best_i + 1
        if audio.size >= self.min_new_speaker_samples:
            if len(self._centroids) < self.max_speakers:
                self._centroids.append(emb.copy())
                self._weights.append(1.0)
                return len(self._centroids)
            return None
        return None

    def peek(self, audio: np.ndarray, *, min_sec: float = 1.0) -> int | None:
        """Labels a partial segment only when it confidently matches an existing speaker (never creates one)."""
        if audio is None or getattr(audio, "size", 0) < int(min_sec * SAMPLE_RATE):
            return None
        if not self._centroids:
            return None
        emb = self._embed(audio)
        if emb is None:
            return None
        best_i, best_sim = self._best(emb)
        if best_i is not None and best_sim >= self.threshold:
            return best_i + 1
        return None
