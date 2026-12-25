"""Streaming utterance segmentation on top of a VAD."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from typing import Any, Protocol

import numpy as np

SAMPLE_RATE = 16000

ENDPOINT_SILENCE_MS = {"fast": 450, "balanced": 650, "accurate": 950}


class VadLike(Protocol):
    def is_speech(self, frame: np.ndarray) -> bool: ...


@dataclass
class SegmentEvent:
    type: str  # "speech_started" | "partial_due" | "endpoint"
    audio: np.ndarray | None = None
    info: dict[str, Any] = field(default_factory=dict)


class Segmenter:
    def __init__(
        self,
        vad: VadLike,
        *,
        endpoint_mode: str = "balanced",
        min_speech_ms: int = 240,
        max_segment_ms: int = 12000,
        preroll_ms: int = 300,
        partial_interval_ms: int = 700,
        sample_rate: int = SAMPLE_RATE,
    ) -> None:
        self.vad = vad
        self.sample_rate = sample_rate
        self.silence_samples = int(ENDPOINT_SILENCE_MS.get(endpoint_mode, 650) * sample_rate / 1000)
        self.min_speech_samples = int(min_speech_ms * sample_rate / 1000)
        self.max_segment_samples = int(max_segment_ms * sample_rate / 1000)
        self.preroll_max_samples = int(preroll_ms * sample_rate / 1000)
        self.partial_interval_samples = int(partial_interval_ms * sample_rate / 1000)

        self.preroll: deque[np.ndarray] = deque()
        self.preroll_samples = 0
        self.parts: list[np.ndarray] = []
        self.segment_samples = 0
        self.speech_samples = 0
        self.silence_samples_cur = 0
        self.onset_samples = 0
        self.candidate_parts: list[np.ndarray] = []
        self.last_partial_samples = 0
        self.speaking = False

    def _trim_preroll(self) -> None:
        while self.preroll_samples > self.preroll_max_samples and self.preroll:
            removed = self.preroll.popleft()
            self.preroll_samples -= len(removed)

    def _audio(self) -> np.ndarray:
        if not self.parts:
            return np.zeros((0,), dtype=np.float32)
        return np.concatenate(self.parts).astype(np.float32, copy=False)

    def _reset_segment(self) -> None:
        self.parts = []
        self.segment_samples = 0
        self.speech_samples = 0
        self.silence_samples_cur = 0
        self.last_partial_samples = 0
        self.speaking = False
        self.candidate_parts = []
        self.onset_samples = 0

    def feed(self, chunk: np.ndarray) -> list[SegmentEvent]:
        events: list[SegmentEvent] = []
        if chunk.size == 0:
            return events
        chunk = chunk.astype(np.float32, copy=False)

        if not self.speaking:
            speech = self.vad.is_speech(chunk)
            self.preroll.append(chunk)
            self.preroll_samples += len(chunk)
            self._trim_preroll()
            if speech:
                self.onset_samples += len(chunk)
                if self.onset_samples < self.min_speech_samples:
                    return events
                # Promote buffered candidate audio + pre-roll into a new segment.
                self.speaking = True
                self.parts = list(self.preroll)
                self.preroll.clear()
                self.preroll_samples = 0
                self.segment_samples = sum(len(p) for p in self.parts)
                self.speech_samples = self.segment_samples
                self.silence_samples_cur = 0
                self.last_partial_samples = self.segment_samples
                self.onset_samples = 0
                events.append(SegmentEvent("speech_started"))
                if self.segment_samples >= self.partial_interval_samples:
                    self.last_partial_samples = self.segment_samples
                    events.append(SegmentEvent("partial_due", audio=self._audio()))
            else:
                self.onset_samples = 0
            return events

        speech = self.vad.is_speech(chunk)
        self.parts.append(chunk)
        self.segment_samples += len(chunk)
        if speech:
            self.speech_samples += len(chunk)
            self.silence_samples_cur = 0
        else:
            self.silence_samples_cur += len(chunk)

        if self.silence_samples_cur >= self.silence_samples or self.speech_samples >= self.max_segment_samples:
            audio = self._audio()
            self._reset_segment()
            self.preroll.clear()
            self.preroll_samples = 0
            events.append(SegmentEvent("endpoint", audio=audio))
            return events

        if speech and (self.segment_samples - self.last_partial_samples) >= self.partial_interval_samples:
            self.last_partial_samples = self.segment_samples
            events.append(SegmentEvent("partial_due", audio=self._audio()))
        return events

    def flush(self) -> list[SegmentEvent]:
        if not self.speaking:
            return []
        audio = self._audio()
        had_speech = self.speech_samples >= self.min_speech_samples
        self._reset_segment()
        self.preroll.clear()
        self.preroll_samples = 0
        if had_speech and audio.size > 0:
            return [SegmentEvent("endpoint", audio=audio, info={"flushed": True})]
        return []
