"""Filters known Whisper-style hallucinations that appear on silence or background noise.

Example: with `language='vi'`, faster-whisper transcribes pure silence as
"Hãy subscribe cho kênh Ghiền Mì Gõ Để không bỏ lỡ những video hấp dẫn".
Silero VAD inside faster-whisper removes most of these; this module is a second line of defense
for text-only engines and for noisy segments that still pass VAD.
"""

from __future__ import annotations

import re
import unicodedata

# Phrases that are essentially never real meeting speech and are classic Whisper hallucinations.
STRONG_HALLUCINATION_MARKERS: tuple[str, ...] = (
    "ghiền mì gõ",
    "ghien mi go",
    "hãy subscribe cho kênh",
    "hay subscribe cho kenh",
    "để không bỏ lỡ những video hấp dẫn",
    "de khong bo lo nhung video hap dan",
    "la la school",
    "amara.org",
    "subtitles by",
    "transcribed by",
    "请不吝点赞",
    "明镜与点点",
    "字幕由",
)

# Generic YouTube/outro phrases: only dropped when the engine already reports low speech confidence.
CONDITIONAL_HALLUCINATION_MARKERS: tuple[str, ...] = (
    "thanks for watching",
    "thank you for watching",
    "please subscribe",
    "like and subscribe",
    "subscribe to my channel",
    "subscribe to the channel",
    "đăng ký kênh",
    "dang ky kenh",
    "cảm ơn các bạn đã theo dõi",
    "cam on cac ban da theo doi",
    "cảm ơn đã xem",
    "hẹn gặp lại trong những video",
    "hen gap lai trong nhung video",
    "hẹn gặp lại trong video",
    "谢谢观看",
    "感谢观看",
    "订阅我的频道",
    "点赞订阅",
)


def _normalize(text: str) -> str:
    value = unicodedata.normalize("NFC", text or "").lower()
    return re.sub(r"\s+", " ", value).strip()


def is_probable_hallucination(
    text: str | None,
    *,
    no_speech_prob: float | None = None,
    avg_logprob: float | None = None,
) -> bool:
    """True when the text looks like a silence/noise hallucination rather than real speech."""
    norm = _normalize(text or "")
    if not norm:
        return False
    if any(marker in norm for marker in STRONG_HALLUCINATION_MARKERS):
        return True
    low_confidence = (no_speech_prob is not None and no_speech_prob >= 0.4) or (
        avg_logprob is not None and avg_logprob <= -0.5
    )
    if low_confidence and any(marker in norm for marker in CONDITIONAL_HALLUCINATION_MARKERS):
        return True
    return False
