"""ASR engine interfaces."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

import numpy as np


class AsrUnavailableError(RuntimeError):
    """Raised when an ASR backend or model cannot be loaded."""


@dataclass
class AsrResult:
    text: str
    language: str | None = None


class AsrEngine(Protocol):
    def transcribe(self, audio: np.ndarray, *, final: bool = False, language: str | None = None) -> AsrResult: ...


class StreamingAsrEngine(Protocol):
    supports_streaming: bool

    def new_stream_state(self, *, language: str | None = None, context: str = "") -> Any: ...
    def stream_push(self, state: Any, audio: np.ndarray) -> AsrResult: ...
    def stream_finish(self, state: Any) -> AsrResult: ...


# Canonical language codes and the names/aliases ASR models use for them.
_LANGUAGE_ALIASES: dict[str, str] = {
    "vi": "vi", "vietnamese": "vi", "vie": "vi", "tiếng việt": "vi", "tieng viet": "vi",
    "en": "en", "english": "en", "eng": "en", "tiếng anh": "en", "tieng anh": "en",
    "zh": "zh", "chinese": "zh", "cmn": "zh", "zh-cn": "zh", "zh-tw": "zh", "zh-hans": "zh",
    "zh-hant": "zh", "zh-sg": "zh", "mandarin": "zh", "中文": "zh", "tiếng trung": "zh", "tieng trung": "zh",
    "ja": "ja", "japanese": "ja", "jpn": "ja", "日本語": "ja", "tiếng nhật": "ja", "tieng nhat": "ja",
    "ko": "ko", "korean": "ko", "kor": "ko", "한국어": "ko", "tiếng hàn": "ko", "tieng han": "ko",
    "fr": "fr", "french": "fr", "fra": "fr", "fre": "fr", "français": "fr", "francais": "fr",
    "de": "de", "german": "de", "deu": "de", "ger": "de", "deutsch": "de",
    "es": "es", "spanish": "es", "spa": "es", "español": "es", "espanol": "es",
    "pt": "pt", "portuguese": "pt", "por": "pt", "português": "pt", "portugues": "pt",
    "it": "it", "italian": "it", "ita": "it", "italiano": "it",
    "ru": "ru", "russian": "ru", "rus": "ru", "русский": "ru",
    "th": "th", "thai": "th", "tha": "th", "ไทย": "th",
    "id": "id", "indonesian": "id", "ind": "id", "bahasa indonesia": "id",
    "ms": "ms", "malay": "ms", "msa": "ms", "may": "ms", "bahasa melayu": "ms",
    "hi": "hi", "hindi": "hi", "hin": "hi", "हिन्दी": "hi", "हिंदी": "hi",
    "ar": "ar", "arabic": "ar", "ara": "ar", "العربية": "ar",
    "tr": "tr", "turkish": "tr", "tur": "tr", "türkçe": "tr", "turkce": "tr",
    "nl": "nl", "dutch": "nl", "nld": "nl", "dut": "nl", "nederlands": "nl",
    "pl": "pl", "polish": "pl", "pol": "pl", "polski": "pl",
    "uk": "uk", "ukrainian": "uk", "ukr": "uk", "українська": "uk",
    "sv": "sv", "swedish": "sv", "swe": "sv", "svenska": "sv",
}


def normalize_language(value: str | None) -> str | None:
    if not value:
        return None
    v = str(value).strip().lower()
    if not v:
        return None
    if v in _LANGUAGE_ALIASES:
        return _LANGUAGE_ALIASES[v]
    base = v.replace("_", "-").split("-")[0]
    if base in _LANGUAGE_ALIASES:
        return _LANGUAGE_ALIASES[base]
    if 2 <= len(base) <= 3 and base.isalpha():
        return base
    return v or None
