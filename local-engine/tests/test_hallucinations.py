"""Tests for the Whisper silence/noise hallucination filter."""

from vnote_local.asr.hallucinations import is_probable_hallucination


def test_known_vietnamese_youtube_hallucination_is_dropped_even_with_confident_scores() -> None:
    # Whisper reports no_speech_prob=0.0 and a high avg_logprob for these on silence.
    text = " Hãy subscribe cho kênh Ghiền Mì Gõ Để không bỏ lỡ những video hấp dẫn"
    assert is_probable_hallucination(text, no_speech_prob=0.0, avg_logprob=-0.07)
    assert is_probable_hallucination("Hãy subscribe cho kênh La La School Để không bỏ lỡ những video hấp dẫn")
    assert is_probable_hallucination("GHIỀN MÌ GÕ")


def test_other_known_stock_phrases_are_dropped() -> None:
    assert is_probable_hallucination("Subtitles by the Amara.org community")
    assert is_probable_hallucination("请不吝点赞 订阅 转发 打赏支持明镜与点点栏目")
    assert is_probable_hallucination("字幕由Amara.org社区提供")


def test_generic_outro_phrases_only_drop_with_low_speech_confidence() -> None:
    phrase = "Thanks for watching!"
    assert is_probable_hallucination(phrase, no_speech_prob=0.8, avg_logprob=-0.9)
    assert is_probable_hallucination(phrase, no_speech_prob=0.5)
    assert is_probable_hallucination(phrase, avg_logprob=-0.6)
    # Confident real speech that happens to say it is kept.
    assert not is_probable_hallucination(phrase, no_speech_prob=0.05, avg_logprob=-0.1)
    assert not is_probable_hallucination("Cảm ơn đã xem", no_speech_prob=0.1, avg_logprob=-0.2)


def test_normal_meeting_speech_is_not_flagged() -> None:
    assert not is_probable_hallucination("是的，也弹了。", no_speech_prob=0.0, avg_logprob=-0.2)
    assert not is_probable_hallucination("Tôi đồng ý với phương án này.", no_speech_prob=0.01, avg_logprob=-0.1)
    assert not is_probable_hallucination("Please review the launch plan by Friday.", no_speech_prob=0.0, avg_logprob=-0.1)
    assert not is_probable_hallucination("")
    assert not is_probable_hallucination(None)
