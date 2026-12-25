import asyncio
import json

import numpy as np
from aiohttp import WSMsgType
from aiohttp.test_utils import TestClient, TestServer

from vnote_local.server import create_app

SR = 16000
FRAME = 640


def speech_frame(level: float = 0.12) -> bytes:
    t = np.arange(FRAME, dtype=np.float32) / SR
    arr = (level * np.sqrt(2) * np.sin(2 * np.pi * 220 * t) * 32767).astype("<i2")
    return arr.tobytes()


def silence_frame() -> bytes:
    return (np.zeros(FRAME, dtype="<i2")).tobytes()


class FakeEngine:
    def __init__(self):
        self.calls = []
        self.loaded_config = None

    def transcribe(self, audio, *, final=False, language=None):
        self.calls.append((audio.size, final, language))
        if final:
            return type("R", (), {"text": "Xin chào", "language": "Vietnamese"})()
        return type("R", (), {"text": "Xin", "language": "Vietnamese"})()


class FakeLanguageEngine:
    """Engine that returns no language, so the server must fall back to the locked channel language."""

    def __init__(self):
        self.languages = []

    def transcribe(self, audio, *, final=False, language=None):
        self.languages.append(language)
        if final:
            return type("R", (), {"text": "你好", "language": None})()
        return type("R", (), {"text": "你", "language": None})()


class FakeStreamingEngine:
    supports_streaming = True

    def __init__(self):
        self.finished = 0
        self.states = 0
        self.init_args = []
        self.push_samples = 0
        self.push_calls = 0

    def new_stream_state(self, *, language=None, context=""):
        self.states += 1
        self.init_args.append((language, context))
        return {"text": "", "lang": "English"}

    def stream_push(self, state, audio):
        self.push_samples += int(audio.size)
        self.push_calls += 1
        state["text"] = (state["text"] + " hello").strip()
        return type("R", (), {"text": state["text"], "language": "English"})()

    def stream_finish(self, state):
        self.finished += 1
        if not state["text"]:
            state["text"] = "hello"
        return type("R", (), {"text": state["text"], "language": "English"})()


class FakeSpeakerEmbedder:
    """Two synthetic voices: louder speech (level > 0.2) is speaker B, normal speech is speaker A."""

    def available(self):
        return True

    def embed(self, audio):
        if audio is None or getattr(audio, "size", 0) == 0:
            return None
        if float(np.max(np.abs(audio))) > 0.2:
            v = np.array([0.0, 1.0], dtype=np.float32)
        else:
            v = np.array([1.0, 0.0], dtype=np.float32)
        return v / np.linalg.norm(v)


async def run_non_streaming_speakers():
    app = create_app(engine_factory=lambda config: FakeEngine(), speaker_embedder=FakeSpeakerEmbedder())
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "faster-whisper",
                "model": "large-v3-turbo",
                "device": "cpu",
                "endpointMode": "fast",
                "speakerDiarization": True,
            }
        )
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"

        async def speak(level):
            for _ in range(35):
                await ws.send_bytes(speech_frame(level))
            for _ in range(30):
                await ws.send_bytes(silence_frame())
            return await collect_until(ws, lambda d: d.get("type") == "final", timeout=8.0)

        first = [d for d in await speak(0.12) if d.get("type") == "final"][-1]
        assert first["speaker"] == 1
        second = [d for d in await speak(0.3) if d.get("type") == "final"][-1]
        assert second["speaker"] == 2
        again = [d for d in await speak(0.12) if d.get("type") == "final"][-1]
        assert again["speaker"] == 1
        await ws.send_json({"type": "stop"})
        await ws.close()


async def run_non_streaming_without_diarization():
    app = create_app(engine_factory=lambda config: FakeEngine(), speaker_embedder=FakeSpeakerEmbedder())
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "faster-whisper",
                "model": "large-v3-turbo",
                "device": "cpu",
                "endpointMode": "fast",
                "speakerDiarization": False,
            }
        )
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"
        for _ in range(35):
            await ws.send_bytes(speech_frame())
        for _ in range(30):
            await ws.send_bytes(silence_frame())
        seen = await collect_until(ws, lambda d: d.get("type") == "final")
        final = [d for d in seen if d.get("type") == "final"][-1]
        assert "speaker" not in final
        await ws.send_json({"type": "stop"})
        await ws.close()


async def run_streaming_speakers():
    app = create_app(engine_factory=lambda config: FakeStreamingEngine(), speaker_embedder=FakeSpeakerEmbedder())
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "qwen3-asr",
                "model": "Qwen/Qwen3-ASR-1.7B",
                "device": "cuda",
                "endpointMode": "fast",
                "qwenRuntime": "vllm",
                "speakerDiarization": True,
            }
        )
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"

        async def speak(level):
            for _ in range(30):
                await ws.send_bytes(speech_frame(level))
            for _ in range(25):
                await ws.send_bytes(silence_frame())
            return await collect_until(ws, lambda d: d.get("type") == "final", timeout=8.0)

        first_seen = await speak(0.12)
        first = [d for d in first_seen if d.get("type") == "final"][-1]
        assert first["speaker"] == 1
        second_seen = await speak(0.3)
        second = [d for d in second_seen if d.get("type") == "final"][-1]
        assert second["speaker"] == 2
        # Once speaker 2 exists, the next utterance from them is labelled on partials too.
        third_seen = await speak(0.3)
        third = [d for d in third_seen if d.get("type") == "final"][-1]
        assert third["speaker"] == 2
        third_partials = [d for d in third_seen if d.get("type") == "partial" and d.get("speaker") == 2]
        assert third_partials, f"expected labelled partials for the known speaker, got {third_seen}"
        await ws.send_json({"type": "stop"})
        await ws.close()


async def run_health_reports_speakers():
    app = create_app(engine_factory=lambda config: FakeEngine(), speaker_embedder=FakeSpeakerEmbedder())
    async with TestClient(TestServer(app)) as client:
        body = await (await client.get("/health")).json()
        assert body["speakers"]["available"] is True
        assert body["backends"]["speakers"] in (True, False)  # depends on sherpa_onnx being installed


async def recv_json(ws, timeout=5.0):
    msg = await asyncio.wait_for(ws.receive(), timeout=timeout)
    assert msg.type == WSMsgType.TEXT, msg.type
    return json.loads(msg.data)


async def collect_until(ws, predicate, timeout=8.0):
    seen = []
    deadline = asyncio.get_event_loop().time() + timeout
    while asyncio.get_event_loop().time() < deadline:
        remaining = max(0.05, deadline - asyncio.get_event_loop().time())
        msg = await asyncio.wait_for(ws.receive(), timeout=remaining)
        if msg.type in (WSMsgType.CLOSED, WSMsgType.CLOSE, WSMsgType.CLOSING):
            break
        if msg.type != WSMsgType.TEXT:
            continue
        data = json.loads(msg.data)
        seen.append(data)
        if predicate(data):
            break
    return seen


async def run_non_streaming_session():
    engines = []

    def factory(config):
        engines.append(config)
        return FakeEngine()

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        health = await client.get("/health")
        assert health.status == 200
        body = await health.json()
        assert body["status"] == "ok"
        assert "backends" in body

        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "faster-whisper",
                "model": "large-v3-turbo",
                "device": "cpu",
                "endpointMode": "fast",
                "languageHints": ["vi", "en"],
                "context": {"terms": ["VNote"]},
            }
        )
        first = await recv_json(ws)
        assert first["type"] == "status" and first["status"] == "loading"
        second = await recv_json(ws)
        assert second["type"] == "status" and second["status"] == "ready"
        assert engines and engines[0]["model"] == "large-v3-turbo"

        for _ in range(30):
            await ws.send_bytes(speech_frame())
        for _ in range(30):
            await ws.send_bytes(silence_frame())

        seen = await collect_until(ws, lambda d: d.get("type") == "final")
        partials = [d for d in seen if d.get("type") == "partial"]
        finals = [d for d in seen if d.get("type") == "final"]
        assert partials and partials[-1]["text"] == "Xin" and partials[-1]["language"] == "vi"
        assert finals and finals[-1]["text"] == "Xin chào" and finals[-1]["language"] == "vi"

        await ws.send_json({"type": "stop"})
        for _ in range(20):
            msg = await asyncio.wait_for(ws.receive(), timeout=3)
            if msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSED, WSMsgType.CLOSING):
                break
        await ws.close()


async def run_streaming_session():
    engines = []

    def factory(config):
        eng = FakeStreamingEngine()
        engines.append(eng)
        return eng

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "qwen3-asr",
                "model": "Qwen/Qwen3-ASR-1.7B",
                "device": "cuda",
                "endpointMode": "fast",
                "language": "en",
                "context": {"text": "Launch review", "terms": ["VNote"]},
            }
        )
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"
        # Locked language and context are forwarded to the streaming state (vLLM).
        assert engines[0].init_args[0] == ("en", "Launch review | Thuật ngữ: VNote")
        # Silence must never be pushed into the streaming model.
        for _ in range(60):
            await ws.send_bytes(silence_frame())
        await asyncio.sleep(0.05)
        assert engines[0].push_calls == 0 and engines[0].push_samples == 0
        # 1.2s of speech in 40ms chunks -> pushes at 0.5s cadence.
        for _ in range(30):
            await ws.send_bytes(speech_frame())
        seen = await collect_until(ws, lambda d: d.get("type") == "partial")
        assert any(d.get("type") == "partial" and "hello" in d.get("text", "") for d in seen)
        await ws.send_json({"type": "stop"})
        rest = await collect_until(ws, lambda d: d.get("type") == "final")
        assert any(d.get("type") == "final" and "hello" in d.get("text", "") for d in rest)
        assert engines[0].finished == 1
        # A stop ends the session without creating an extra streaming state.
        assert engines[0].states == 1
        await ws.close()

async def run_streaming_long_continuous_speech():
    """Continuous speech (no pause) must be cut into bounded segments instead of growing state forever."""
    engines = []

    def factory(config):
        eng = FakeStreamingEngine()
        engines.append(eng)
        return eng

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json({"type": "config", "backend": "qwen3-asr", "model": "Qwen/Qwen3-ASR-1.7B", "device": "cuda", "endpointMode": "fast"})
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"
        # 13.5s of continuous speech: max segment is 12s, so at least one segment is finalized
        # even though the VAD never sees the endpoint silence.
        for _ in range(int(13.5 * 16000 / FRAME)):
            await ws.send_bytes(speech_frame())
            if engines[0].finished >= 1:
                break
            await asyncio.sleep(0.001)
        seen = await collect_until(ws, lambda d: d.get("type") == "final", timeout=8.0)
        assert any(d.get("type") == "final" for d in seen)
        assert engines[0].finished >= 1
        # A fresh state was created after the segment for the next utterance.
        assert engines[0].states >= 2
        await ws.send_json({"type": "stop"})
        await ws.close()

async def run_streaming_finalize_resets_state():
    engines = []

    def factory(config):
        eng = FakeStreamingEngine()
        engines.append(eng)
        return eng

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json({"type": "config", "backend": "qwen3-asr", "model": "Qwen/Qwen3-ASR-1.7B", "device": "cuda", "endpointMode": "fast"})
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"
        for _ in range(20):
            await ws.send_bytes(speech_frame())
        await asyncio.sleep(0.05)
        await ws.send_json({"type": "finalize"})
        seen = await collect_until(ws, lambda d: d.get("type") == "final")
        assert any(d.get("type") == "final" for d in seen)
        assert engines[0].finished == 1
        assert engines[0].states == 2  # reset for the next utterance after finalize
        await ws.send_json({"type": "stop"})
        await ws.close()


async def run_locked_language_session():
    engines = []

    def factory(config):
        eng = FakeLanguageEngine()
        engines.append(eng)
        return eng

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json(
            {
                "type": "config",
                "backend": "faster-whisper",
                "model": "large-v3-turbo",
                "device": "cpu",
                "endpointMode": "fast",
                "languageHints": ["vi", "zh"],
                "language": "zh",
            }
        )
        assert (await recv_json(ws))["status"] == "loading"
        assert (await recv_json(ws))["status"] == "ready"
        for _ in range(30):
            await ws.send_bytes(speech_frame())
        for _ in range(30):
            await ws.send_bytes(silence_frame())
        seen = await collect_until(ws, lambda d: d.get("type") == "final")
        partials = [d for d in seen if d.get("type") == "partial"]
        finals = [d for d in seen if d.get("type") == "final"]
        assert partials and partials[-1]["text"] == "你" and partials[-1]["language"] == "zh"
        assert finals and finals[-1]["text"] == "你好" and finals[-1]["language"] == "zh"
        assert engines[0].languages and all(lang == "zh" for lang in engines[0].languages)
        await ws.send_json({"type": "stop"})
        await ws.close()


async def run_config_error():
    def factory(config):
        raise RuntimeError("model not found")

    app = create_app(engine_factory=factory)
    async with TestClient(TestServer(app)) as client:
        ws = await client.ws_connect("/ws/transcribe")
        await ws.send_json({"type": "config", "backend": "qwen3-asr", "model": "bad-model"})
        seen = await collect_until(ws, lambda d: d.get("type") == "error")
        assert any("model not found" in d.get("message", "") for d in seen)
        await ws.close()


def test_non_streaming_protocol():
    asyncio.run(run_non_streaming_session())


def test_streaming_protocol():
    asyncio.run(run_streaming_session())


def test_locked_language_is_forwarded_and_used_as_fallback():
    asyncio.run(run_locked_language_session())


def test_streaming_long_continuous_speech_is_bounded():
    asyncio.run(run_streaming_long_continuous_speech())

def test_streaming_finalize_flushes_and_resets_state():
    asyncio.run(run_streaming_finalize_resets_state())

def test_config_load_error_is_reported():
    asyncio.run(run_config_error())


def test_non_streaming_speaker_diarization():
    asyncio.run(run_non_streaming_speakers())

def test_non_streaming_speaker_diarization_can_be_disabled():
    asyncio.run(run_non_streaming_without_diarization())

def test_streaming_speaker_diarization():
    asyncio.run(run_streaming_speakers())

def test_health_reports_speaker_model_status():
    asyncio.run(run_health_reports_speakers())
