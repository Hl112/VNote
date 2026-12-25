"""VNote local ASR sidecar: HTTP /health + WebSocket /ws/transcribe."""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import inspect
import json
import logging
import os
import time
from typing import Any, Awaitable, Callable

import numpy as np
from aiohttp import WSMsgType, web

from . import __version__
from .asr import create_engine, normalize_language
from .asr.hallucinations import is_probable_hallucination
from .audio import pcm16_to_float32
from .segmenter import ENDPOINT_SILENCE_MS, Segmenter
from .speaker import SpeakerEmbedder, SpeakerTracker, resolve_speaker_model
from .vad import AdaptiveEnergyVad

log = logging.getLogger("vnote_local")

EngineFactory = Callable[[dict[str, Any]], Any]


def available_backends() -> dict[str, bool]:
    def has(name: str) -> bool:
        try:
            return importlib.util.find_spec(name) is not None
        except Exception:
            return False

    return {
        "faster-whisper": has("faster_whisper"),
        "qwen3-asr": has("qwen_asr"),
        "vllm": has("vllm"),
        "speakers": has("sherpa_onnx"),
    }


async def _send(ws: web.WebSocketResponse, payload: dict[str, Any]) -> None:
    if ws.closed:
        return
    try:
        await ws.send_json(payload)
    except Exception:
        pass


def _accepts_language(fn: Any) -> bool:
    try:
        return "language" in inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return False


async def _run_asr(engine: Any, audio: np.ndarray, final: bool, language: str | None = None) -> Any:
    lang = normalize_language(language)
    if lang and _accepts_language(engine.transcribe):
        return await asyncio.to_thread(lambda: engine.transcribe(audio, final=final, language=lang))
    return await asyncio.to_thread(lambda: engine.transcribe(audio, final=final))


async def _get_engine(app: web.Application, config: dict[str, Any]) -> Any:
    key = json.dumps(
        {
            "backend": config.get("backend"),
            "model": config.get("model"),
            "device": config.get("device"),
            "qwenRuntime": config.get("qwenRuntime"),
            "context": config.get("context"),
        },
        sort_keys=True,
    )
    engines: dict[str, Any] = app["engines"]
    if key in engines:
        return engines[key]
    locks: dict[str, asyncio.Lock] = app["engine_locks"]
    lock = locks.setdefault(key, asyncio.Lock())
    async with lock:
        if key in engines:
            return engines[key]
        factory: EngineFactory = app["engine_factory"]
        engine = await asyncio.to_thread(factory, config)
        engines[key] = engine
        return engine


def _make_tracker(app: web.Application, config: dict[str, Any]) -> SpeakerTracker | None:
    """One speaker tracker per WebSocket session/channel, when enabled and the model is installed."""
    if config.get("speakerDiarization") is False:
        return None
    embedder = app.get("speaker_embedder")
    if embedder is None or not embedder.available():
        return None
    return SpeakerTracker(embedder.embed)


def _with_speaker(payload: dict[str, Any], speaker: int | None) -> dict[str, Any]:
    if speaker is not None:
        payload["speaker"] = int(speaker)
    return payload


async def _handle_non_streaming(
    ws: web.WebSocketResponse,
    engine: Any,
    config: dict[str, Any],
    tracker: SpeakerTracker | None = None,
) -> None:
    segmenter = Segmenter(AdaptiveEnergyVad(), endpoint_mode=str(config.get("endpointMode") or "balanced"))
    channel_language = normalize_language(config.get("language"))
    last_partial = ""

    def result_language(res: Any) -> str | None:
        return normalize_language(getattr(res, "language", None)) or channel_language

    async def process_endpoint(audio: np.ndarray | None) -> None:
        nonlocal last_partial
        if audio is None or audio.size == 0:
            return
        try:
            res = await _run_asr(engine, audio, True, channel_language)
        except Exception as exc:
            await _send(ws, {"type": "error", "message": str(exc)})
            return
        text = (getattr(res, "text", "") or "").strip()
        last_partial = ""
        if is_probable_hallucination(text):
            return
        if text:
            speaker = await asyncio.to_thread(tracker.assign, audio) if tracker is not None else None
            await _send(
                ws,
                _with_speaker(
                    {"type": "final", "text": text, "language": result_language(res)},
                    speaker,
                ),
            )

    async def process_events(events: list[Any]) -> None:
        nonlocal last_partial
        for ev in events:
            if ev.type == "speech_started":
                last_partial = ""
            elif ev.type == "partial_due" and ev.audio is not None and ev.audio.size > 0:
                try:
                    res = await _run_asr(engine, ev.audio, False, channel_language)
                except Exception as exc:
                    await _send(ws, {"type": "error", "message": str(exc)})
                    continue
                text = (getattr(res, "text", "") or "").strip()
                if text and text != last_partial and not is_probable_hallucination(text):
                    last_partial = text
                    speaker = await asyncio.to_thread(tracker.peek, ev.audio) if tracker is not None else None
                    await _send(
                        ws,
                        _with_speaker(
                            {"type": "partial", "text": text, "language": result_language(res)},
                            speaker,
                        ),
                    )
            elif ev.type == "endpoint":
                await process_endpoint(ev.audio)

    while True:
        msg = await ws.receive()
        if msg.type == WSMsgType.BINARY:
            audio = pcm16_to_float32(msg.data)
            await process_events(segmenter.feed(audio))
        elif msg.type == WSMsgType.TEXT:
            try:
                data = json.loads(msg.data)
            except Exception:
                continue
            mtype = data.get("type") if isinstance(data, dict) else None
            if mtype == "finalize":
                await process_events(segmenter.flush())
            elif mtype == "stop":
                await process_events(segmenter.flush())
                break
        elif msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED, WSMsgType.ERROR):
            break


STREAM_PUSH_SAMPLES = 8000  # 0.5 s at 16 kHz
STREAM_PREROLL_MS = 300
STREAM_MIN_SPEECH_MS = 240
STREAM_MAX_SEGMENT_MS = 12000


def _stream_context(config: dict[str, Any]) -> str:
    ctx = config.get("context") or {}
    if not isinstance(ctx, dict):
        return ""
    parts: list[str] = []
    text = str(ctx.get("text") or "").strip()
    if text:
        parts.append(text)
    terms = [str(t).strip() for t in (ctx.get("terms") or []) if str(t).strip()]
    if terms:
        parts.append("Thuật ngữ: " + ", ".join(terms[:40]))
    return " | ".join(parts)[:400]


async def _handle_streaming(
    ws: web.WebSocketResponse,
    engine: Any,
    config: dict[str, Any],
    tracker: SpeakerTracker | None = None,
) -> None:
    """True-streaming ASR (vLLM). Only speech regions are fed to the model and every segment is
    bounded in length, so the streaming state never grows without limit (vLLM re-feeds the whole
    segment on each chunk; an unbounded state eventually exhausts context/VRAM and kills the engine).
    """
    mode = str(config.get("endpointMode") or "balanced")
    channel_language = normalize_language(config.get("language"))
    context_text = _stream_context(config)
    silence_samples = int(ENDPOINT_SILENCE_MS.get(mode, 650) * 16000 / 1000)
    min_speech_samples = int(STREAM_MIN_SPEECH_MS * 16000 / 1000)
    max_segment_samples = int(STREAM_MAX_SEGMENT_MS * 16000 / 1000)
    preroll_max = int(STREAM_PREROLL_MS * 16000 / 1000)
    vad = AdaptiveEnergyVad()

    async def make_state() -> Any:
        return await asyncio.to_thread(
            lambda: engine.new_stream_state(language=channel_language, context=context_text)
        )

    # The vLLM backend loads/initializes the model here (can take ~30-60 s on first use),
    # so "ready" is only sent once the streaming state actually exists.
    state = await make_state()
    await _send(ws, {"type": "status", "status": "ready", "message": "Engine local đã sẵn sàng."})

    speaking = False
    preroll: list[np.ndarray] = []
    preroll_samples = 0
    pending = np.zeros((0,), dtype=np.float32)
    onset_samples = 0
    speech_samples = 0
    segment_samples = 0
    silent = 0
    last_partial = ""
    segment_chunks: list[np.ndarray] = []

    def clear_audio() -> None:
        nonlocal pending, preroll, preroll_samples, onset_samples, speech_samples, segment_samples, silent, segment_chunks
        pending = np.zeros((0,), dtype=np.float32)
        preroll = []
        preroll_samples = 0
        onset_samples = 0
        speech_samples = 0
        segment_samples = 0
        silent = 0
        segment_chunks = []

    def segment_audio() -> np.ndarray:
        if not segment_chunks:
            return np.zeros((0,), dtype=np.float32)
        if len(segment_chunks) == 1:
            return segment_chunks[0]
        return np.concatenate(segment_chunks).astype(np.float32, copy=False)

    async def peek_speaker() -> int | None:
        if tracker is None or segment_samples < 16000:  # need ~1 s before guessing a partial speaker
            return None
        audio = segment_audio()
        if audio.size == 0:
            return None
        return await asyncio.to_thread(tracker.peek, audio)

    async def push(audio: np.ndarray) -> Any | None:
        nonlocal last_partial
        if audio.size == 0:
            return None
        try:
            res = await asyncio.to_thread(lambda: engine.stream_push(state, audio))
        except Exception as exc:
            await _send(ws, {"type": "error", "message": str(exc)})
            return None
        text = (getattr(res, "text", "") or "").strip()
        if text and text != last_partial and not is_probable_hallucination(text):
            last_partial = text
            speaker = await peek_speaker()
            await _send(
                ws,
                _with_speaker(
                    {
                        "type": "partial",
                        "text": text,
                        "language": normalize_language(getattr(res, "language", None)) or channel_language,
                    },
                    speaker,
                ),
            )
        return res

    async def finish_segment(*, reset: bool = True) -> None:
        nonlocal state, speaking, last_partial, pending
        if pending.size > 0:
            await push(pending)
            pending = np.zeros((0,), dtype=np.float32)
        res = None
        try:
            res = await asyncio.to_thread(lambda: engine.stream_finish(state))
        except Exception as exc:
            await _send(ws, {"type": "error", "message": str(exc)})
        text = ((getattr(res, "text", "") if res is not None else last_partial) or "").strip()
        if text and not is_probable_hallucination(text):
            speaker = None
            if tracker is not None:
                audio = segment_audio()
                if audio.size > 0:
                    speaker = await asyncio.to_thread(tracker.assign, audio)
            await _send(
                ws,
                _with_speaker(
                    {
                        "type": "final",
                        "text": text,
                        "language": (normalize_language(getattr(res, "language", None)) if res is not None else None)
                        or channel_language,
                    },
                    speaker,
                ),
            )
        speaking = False
        last_partial = ""
        clear_audio()
        if reset:
            state = await make_state()

    while True:
        msg = await ws.receive()
        if msg.type == WSMsgType.BINARY:
            audio = pcm16_to_float32(msg.data)
            if audio.size == 0:
                continue
            is_speech = vad.is_speech(audio)
            if not speaking:
                # Wait until enough speech is detected, keeping a short pre-roll so the first
                # syllable is not clipped. Silence is never sent to the model.
                preroll.append(audio)
                preroll_samples += audio.size
                while preroll_samples > preroll_max and preroll:
                    preroll_samples -= len(preroll.pop(0))
                if not is_speech:
                    onset_samples = 0
                    continue
                onset_samples += audio.size
                if onset_samples < min_speech_samples:
                    continue
                speaking = True
                onset_samples = 0
                buffered = np.concatenate(preroll) if preroll else audio
                preroll = []
                preroll_samples = 0
                pending = buffered.astype(np.float32, copy=False)
                segment_chunks = [buffered.astype(np.float32, copy=False)]
                segment_samples = int(buffered.size)
                speech_samples = int(buffered.size)
                silent = 0
            else:
                pending = np.concatenate([pending, audio]) if pending.size else audio
                segment_chunks.append(audio.astype(np.float32, copy=False))
                segment_samples += int(audio.size)
                if is_speech:
                    speech_samples += int(audio.size)
                    silent = 0
                else:
                    silent += int(audio.size)

            if pending.size >= STREAM_PUSH_SAMPLES and segment_samples > 1600:
                chunk = pending
                pending = np.zeros((0,), dtype=np.float32)
                await push(chunk)

            hit_endpoint = speech_samples >= min_speech_samples and silent >= silence_samples
            hit_limit = segment_samples >= max_segment_samples
            if hit_endpoint or hit_limit:
                await finish_segment(reset=True)
        elif msg.type == WSMsgType.TEXT:
            try:
                data = json.loads(msg.data)
            except Exception:
                continue
            mtype = data.get("type") if isinstance(data, dict) else None
            if mtype in ("stop", "finalize"):
                if speaking or pending.size > 0:
                    await finish_segment(reset=(mtype != "stop"))
                if mtype == "stop":
                    break
        elif msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED, WSMsgType.ERROR):
            break


async def ws_transcribe(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(heartbeat=30.0, max_msg_size=8 * 1024 * 1024)
    await ws.prepare(request)
    try:
        first = await asyncio.wait_for(ws.receive(), timeout=15)
    except Exception:
        await ws.close(code=1008, message=b"config required")
        return ws
    if first.type != WSMsgType.TEXT:
        await ws.close(code=1008, message=b"config required")
        return ws
    try:
        config = json.loads(first.data)
    except Exception:
        config = None
    if not isinstance(config, dict) or config.get("type") != "config":
        await _send(ws, {"type": "status", "status": "error", "message": "Thiếu cấu hình (config) cho phiên local."})
        await ws.close(code=1008)
        return ws
    if not config.get("backend") or not str(config.get("model") or "").strip():
        await _send(ws, {"type": "status", "status": "error", "message": "Thiếu backend hoặc model ASR."})
        await ws.close(code=1008)
        return ws

    await _send(ws, {"type": "status", "status": "loading", "message": f"Đang nạp model {config.get('model')}…"})
    try:
        engine = await _get_engine(request.app, config)
    except Exception as exc:
        message = str(exc) or "Không nạp được model ASR."
        await _send(ws, {"type": "error", "message": message, "fatal": True})
        await _send(ws, {"type": "status", "status": "error", "message": message})
        await ws.close(code=1011)
        return ws
    tracker = _make_tracker(request.app, config)
    try:
        if getattr(engine, "supports_streaming", False):
            await _handle_streaming(ws, engine, config, tracker)
        else:
            await _send(ws, {"type": "status", "status": "ready", "message": "Engine local đã sẵn sàng."})
            await _handle_non_streaming(ws, engine, config, tracker)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # pragma: no cover - defensive
        log.exception("session error")
        await _send(ws, {"type": "error", "message": f"Lỗi phiên local: {exc}"})
    finally:
        if not ws.closed:
            await ws.close()
    return ws


async def health(request: web.Request) -> web.Response:
    app = request.app
    embedder: SpeakerEmbedder | None = app.get("speaker_embedder")
    speakers_available = bool(embedder is not None and embedder.available())
    return web.json_response(
        {
            "status": "ok",
            "service": "vnote-local",
            "version": __version__,
            "backends": available_backends(),
            "loaded_models": len(app.get("engines", {})),
            "speakers": {
                "available": speakers_available,
                "model": os.path.basename(getattr(embedder, "model_path", "") or "")
                if speakers_available and embedder is not None
                else "",
            },
            "pid": os.getpid(),
        }
    )


def create_app(
    engine_factory: EngineFactory | None = None,
    *,
    models_dir: str | None = None,
    speaker_model: str | None = None,
    speaker_embedder: SpeakerEmbedder | None = None,
) -> web.Application:
    app = web.Application()
    app["engine_factory"] = engine_factory or create_engine
    app["engines"] = {}
    app["engine_locks"] = {}
    app["models_dir"] = models_dir or ""
    if speaker_embedder is None:
        model_path = resolve_speaker_model(models_dir, speaker_model)
        speaker_embedder = SpeakerEmbedder(model_path) if model_path else None
    app["speaker_embedder"] = speaker_embedder
    app.router.add_get("/health", health)
    app.router.add_get("/ws/transcribe", ws_transcribe)
    return app


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="VNote local ASR sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--models-dir", default="")
    parser.add_argument("--speaker-model", default="", help="Đường dẫn model ONNX phân biệt người nói (tùy chọn)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="[vnote-local] %(message)s")
    # Keep the event loop responsive while large models load in worker threads.
    web.run_app(
        create_app(models_dir=args.models_dir or None, speaker_model=args.speaker_model or None),
        host=args.host,
        port=args.port,
        print=None,
    )


if __name__ == "__main__":
    main()
