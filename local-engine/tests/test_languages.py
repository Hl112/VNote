"""Language normalization tests for the local ASR sidecar."""

from vnote_local.asr.base import normalize_language


def test_normalizes_common_names_and_codes() -> None:
    assert normalize_language("Vietnamese") == "vi"
    assert normalize_language("vi-VN") == "vi"
    assert normalize_language("English") == "en"
    assert normalize_language("en-US") == "en"
    assert normalize_language("Chinese") == "zh"
    assert normalize_language("zh-CN") == "zh"
    assert normalize_language("zh-TW") == "zh"
    assert normalize_language("zh-Hant") == "zh"
    assert normalize_language("Mandarin") == "zh"
    assert normalize_language("Japanese") == "ja"
    assert normalize_language("ja-JP") == "ja"
    assert normalize_language("Korean") == "ko"
    assert normalize_language("French") == "fr"
    assert normalize_language("German") == "de"
    assert normalize_language("Spanish") == "es"
    assert normalize_language("Russian") == "ru"
    assert normalize_language("Thai") == "th"
    assert normalize_language("Indonesian") == "id"
    assert normalize_language("Arabic") == "ar"
    assert normalize_language("Turkish") == "tr"


def test_preserves_unknown_codes_and_handles_empty() -> None:
    assert normalize_language(None) is None
    assert normalize_language("") is None
    assert normalize_language("   ") is None
    assert normalize_language("yue") == "yue"
    assert normalize_language("xx-YY") == "xx"
