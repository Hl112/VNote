import numpy as np

from vnote_local.segmenter import Segmenter
from vnote_local.vad import AdaptiveEnergyVad

SR = 16000
FRAME = 640  # 40 ms


def speech(level: float = 0.12) -> np.ndarray:
    # Simple tone so RMS equals roughly `level`.
    t = np.arange(FRAME, dtype=np.float32) / SR
    return (level * np.sqrt(2) * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


def silence() -> np.ndarray:
    return np.zeros(FRAME, dtype=np.float32)


def test_segmenter_emits_partial_and_endpoint_with_energy_vad():
    seg = Segmenter(AdaptiveEnergyVad(), endpoint_mode="balanced", partial_interval_ms=700)
    events = []
    for _ in range(4):
        events += seg.feed(silence())
    assert events == []

    # Onset needs >= 240 ms of speech (6 frames).
    for _ in range(7):
        events += seg.feed(speech())
    types = [e.type for e in events]
    assert "speech_started" in types
    assert not any(t == "endpoint" for t in types)

    # Keep talking ~1.2s -> at least one partial_due.
    for _ in range(30):
        events += seg.feed(speech())
    assert any(e.type == "partial_due" and e.audio is not None and e.audio.size > 0 for e in events)

    # Silence long enough -> endpoint; audio keeps the speech content.
    endpoint = None
    for _ in range(30):
        for ev in seg.feed(silence()):
            events.append(ev)
            if ev.type == "endpoint":
                endpoint = ev
        if endpoint:
            break
    assert endpoint is not None and endpoint.audio is not None
    assert endpoint.audio.size >= FRAME * 30
    assert float(np.max(np.abs(endpoint.audio))) > 0.05
    assert not seg.speaking


def test_segmenter_endpoint_mode_changes_silence_threshold():
    def silence_frames_needed(mode: str) -> int:
        seg = Segmenter(AdaptiveEnergyVad(), endpoint_mode=mode, min_speech_ms=160)
        for _ in range(8):
            seg.feed(speech())
        for i in range(1, 60):
            if any(e.type == "endpoint" for e in seg.feed(silence())):
                return i
        return -1

    fast = silence_frames_needed("fast")
    balanced = silence_frames_needed("balanced")
    accurate = silence_frames_needed("accurate")
    assert 8 <= fast < balanced < accurate < 40


def test_segmenter_ignores_pure_silence_and_flush_returns_pending_speech():
    seg = Segmenter(AdaptiveEnergyVad(), endpoint_mode="balanced")
    for _ in range(100):
        assert seg.feed(silence()) == []
    assert seg.flush() == []

    for _ in range(12):
        seg.feed(speech())
    flushed = seg.flush()
    assert len(flushed) == 1 and flushed[0].type == "endpoint"
    assert flushed[0].info.get("flushed") is True
    assert flushed[0].audio is not None and flushed[0].audio.size > 0
    assert seg.flush() == []
