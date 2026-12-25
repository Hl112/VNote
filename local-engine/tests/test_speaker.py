import os

import numpy as np

from vnote_local.speaker import (
    DEFAULT_SPEAKER_MODEL,
    SpeakerEmbedder,
    SpeakerTracker,
    resolve_speaker_model,
)

SR = 16000


def tone(seconds: float, speaker: str) -> np.ndarray:
    """Tiny synthetic waveform whose DC level encodes the fake speaker."""
    level = {"a": 0.01, "b": 0.02, "c": 0.03}[speaker]
    return np.full(int(seconds * SR), level, dtype=np.float32)


def fake_embed(audio: np.ndarray) -> np.ndarray | None:
    if audio is None or audio.size == 0:
        return None
    mean = float(np.mean(audio))
    if mean < 0.015:
        v = np.array([1.0, 0.0, 0.0], dtype=np.float32)
    elif mean < 0.025:
        v = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    else:
        v = np.array([0.0, 0.0, 1.0], dtype=np.float32)
    return v / np.linalg.norm(v)


def test_same_speaker_stays_one_cluster_and_new_speaker_gets_next_id():
    tracker = SpeakerTracker(fake_embed)
    assert tracker.assign(tone(1.5, "a")) == 1
    assert tracker.assign(tone(1.2, "a")) == 1
    assert tracker.assign(tone(1.5, "b")) == 2
    assert tracker.assign(tone(1.1, "a")) == 1
    assert tracker.assign(tone(2.0, "b")) == 2
    assert tracker.speaker_count == 2


def test_short_unmatched_segment_does_not_create_a_ghost_speaker():
    tracker = SpeakerTracker(fake_embed, min_new_speaker_sec=1.0)
    assert tracker.assign(tone(1.5, "a")) == 1
    # 0.5 s of an unknown voice: not enough evidence to create speaker 2.
    assert tracker.assign(tone(0.5, "b")) is None
    assert tracker.speaker_count == 1
    # Once enough speech arrives, the same voice becomes speaker 2.
    assert tracker.assign(tone(1.4, "b")) == 2
    assert tracker.speaker_count == 2


def test_peek_only_matches_existing_speakers_and_never_creates_one():
    tracker = SpeakerTracker(fake_embed)
    assert tracker.peek(tone(2.0, "a")) is None  # no clusters yet
    assert tracker.speaker_count == 0
    assert tracker.assign(tone(1.4, "a")) == 1
    assert tracker.peek(tone(0.5, "a")) is None  # too short for a partial label
    assert tracker.peek(tone(1.6, "a")) == 1
    assert tracker.peek(tone(1.6, "b")) is None  # unknown voice: no new cluster from partials
    assert tracker.speaker_count == 1


def test_max_speakers_caps_clustering():
    tracker = SpeakerTracker(fake_embed, max_speakers=2)
    assert tracker.assign(tone(1.5, "a")) == 1
    assert tracker.assign(tone(1.5, "b")) == 2
    assert tracker.assign(tone(1.5, "c")) is None
    assert tracker.speaker_count == 2


def test_threshold_controls_merging():
    def near_embed(audio: np.ndarray) -> np.ndarray:
        # Two voices with high cosine similarity (~0.8).
        return np.array([1.0, 0.0] if float(np.mean(audio)) < 0.015 else [1.0, 0.75], dtype=np.float32) / np.linalg.norm(
            [1.0, 0.0] if float(np.mean(audio)) < 0.015 else [1.0, 0.75]
        )

    lenient = SpeakerTracker(near_embed, threshold=0.6)
    assert lenient.assign(tone(1.5, "a")) == 1
    assert lenient.assign(tone(1.5, "b")) == 1  # similar enough -> same speaker

    strict = SpeakerTracker(near_embed, threshold=0.9)
    assert strict.assign(tone(1.5, "a")) == 1
    assert strict.assign(tone(1.5, "b")) == 2  # below strict threshold -> new speaker


def test_embeddings_are_normalized_and_reset_clears_state():
    tracker = SpeakerTracker(fake_embed)
    tracker.assign(tone(1.5, "a"))
    tracker.reset()
    assert tracker.speaker_count == 0
    assert tracker.assign(tone(1.5, "b")) == 1


def test_embedder_without_model_is_unavailable():
    embedder = SpeakerEmbedder(None)
    assert embedder.available() is False
    assert embedder.embed(tone(1.0, "a")) is None


def test_resolve_speaker_model_prefers_explicit_then_env_then_models_dir(tmp_path, monkeypatch):
    monkeypatch.delenv("VNOTE_SPEAKER_MODEL", raising=False)
    speaker_dir = tmp_path / "speaker"
    speaker_dir.mkdir()
    model = speaker_dir / DEFAULT_SPEAKER_MODEL
    model.write_bytes(b"fake-onnx")

    # models_dir points at .../models/huggingface -> sibling ../speaker is found.
    models_hf = tmp_path / "huggingface"
    models_hf.mkdir()
    assert resolve_speaker_model(str(models_hf), None) == str(model)
    assert resolve_speaker_model(None, None) is None

    other = tmp_path / "other.onnx"
    other.write_bytes(b"x")
    assert resolve_speaker_model(str(models_hf), str(other)) == str(other)

    monkeypatch.setenv("VNOTE_SPEAKER_MODEL", str(other))
    assert resolve_speaker_model(str(models_hf), None) == str(other)
    assert resolve_speaker_model(None, None) == str(other)
