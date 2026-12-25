"""Lightweight adaptive energy VAD (works offline, no model download required)."""

from __future__ import annotations

import numpy as np

from .audio import rms


class AdaptiveEnergyVad:
    """Adaptive noise-floor VAD operating on short 16 kHz frames."""

    def __init__(self, *, min_threshold: float = 0.008, off_threshold: float = 0.004, noise_factor: float = 2.5):
        self.min_threshold = min_threshold
        self.off_threshold = off_threshold
        self.noise_factor = noise_factor
        self.noise_floor = 0.002
        self._speaking = False

    def is_speech(self, frame: np.ndarray) -> bool:
        level = rms(frame)
        on = max(self.min_threshold, self.noise_floor * self.noise_factor)
        off = max(self.off_threshold, self.noise_floor * 1.8)
        if self._speaking:
            speaking = level >= off
        else:
            speaking = level >= on
        if not speaking:
            self.noise_floor = self.noise_floor * 0.96 + level * 0.04
        self._speaking = speaking
        return speaking
