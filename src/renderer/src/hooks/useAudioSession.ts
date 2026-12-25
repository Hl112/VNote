import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppInfo, SettingsPublic, SttChannelRequest, Turn, TurnChannel } from '@shared/types';
import {
  captureMicrophone,
  captureSystemAudio,
  describeCaptureError,
  rmsToLevel,
  startPcmPipeline,
  type AudioCaptureHandle,
  type SystemAudioCapture
} from '../lib/audio';
import { DEMO_SCRIPT, DEMO_TITLE } from '../lib/demo';

export type SessionStatus = 'idle' | 'starting' | 'live' | 'stopping';
export type SessionMode = 'live' | 'demo';
export type ChannelStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'closed';
export type ToastTone = 'success' | 'error' | 'info';
export type Notify = (message: string, tone?: ToastTone) => void;

export interface ChannelUi {
  status: ChannelStatus;
  level: number;
}

interface Params {
  settings: SettingsPublic | null;
  appInfo: AppInfo | null;
  turns: Turn[];
  setTurns: Dispatch<SetStateAction<Turn[]>>;
  beforeStart: (mode: SessionMode) => Promise<void>;
  afterStop: () => void;
  notify: Notify;
  openSettings: () => void;
}

interface DemoRun {
  cancelled: boolean;
  timers: Set<number>;
  resolvers: Set<() => void>;
  id: string;
}

class CaptureError extends Error {}

function upsertTurn(prev: Turn[], turn: Turn): Turn[] {
  const idx = prev.findIndex((t) => t.id === turn.id);
  if (idx === -1) return [...prev, turn];
  if (prev[idx].status === 'final' && turn.status === 'partial') return prev;
  const next = prev.slice();
  next[idx] = turn;
  return next;
}

function splitGlossary(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 80);
}

const OFF_CHANNELS: Record<TurnChannel, ChannelUi> = {
  mic: { status: 'off', level: 0 },
  system: { status: 'off', level: 0 }
};

export function useAudioSession(params: Params) {
  const { settings, appInfo, turns, setTurns, beforeStart, afterStop, notify, openSettings } = params;

  const [status, setStatus] = useState<SessionStatus>('idle');
  const [mode, setMode] = useState<SessionMode | null>(null);
  const [levels, setLevels] = useState<Record<TurnChannel, number>>({ mic: 0, system: 0 });
  const [channelUi, setChannelUi] = useState<Record<TurnChannel, ChannelUi>>(OFF_CHANNELS);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [paused, setPaused] = useState(false);
  const [channelEnabled, setChannelEnabled] = useState<Record<TurnChannel, boolean>>({ mic: false, system: false });
  const [sessionChannels, setSessionChannels] = useState<Record<TurnChannel, boolean>>({ mic: false, system: false });

  const statusRef = useRef<SessionStatus>('idle');
  const pausedRef = useRef(false);
  const channelEnabledRef = useRef<Record<TurnChannel, boolean>>({ mic: false, system: false });
  const sessionChannelsRef = useRef<Record<TurnChannel, boolean>>({ mic: false, system: false });
  const modeRef = useRef<SessionMode | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const appInfoRef = useRef(appInfo);
  appInfoRef.current = appInfo;
  const beforeStartRef = useRef(beforeStart);
  beforeStartRef.current = beforeStart;
  const afterStopRef = useRef(afterStop);
  afterStopRef.current = afterStop;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const openSettingsRef = useRef(openSettings);
  openSettingsRef.current = openSettings;

  const capturesRef = useRef<Map<string, AudioCaptureHandle>>(new Map());
  const startedAtRef = useRef(0);
  const lastLevelAtRef = useRef<Record<TurnChannel, number>>({ mic: 0, system: 0 });
  const demoRunRef = useRef<DemoRun | null>(null);

  const updateLevel = useCallback((channel: TurnChannel, level: number) => {
    const now = performance.now();
    if (now - lastLevelAtRef.current[channel] < 65) return;
    lastLevelAtRef.current[channel] = now;
    setLevels((prev) => (prev[channel] === level ? prev : { ...prev, [channel]: level }));
  }, []);

  const setChannelStatus = useCallback((channel: TurnChannel, next: ChannelStatus) => {
    setChannelUi((prev) => (prev[channel].status === next ? prev : { ...prev, [channel]: { ...prev[channel], status: next } }));
  }, []);

  const stopAllCaptures = useCallback(async () => {
    const handles = [...capturesRef.current.values()];
    capturesRef.current.clear();
    await Promise.allSettled(handles.map((h) => h.stop()));
    setLevels({ mic: 0, system: 0 });
    lastLevelAtRef.current = { mic: 0, system: 0 };
  }, []);

  const cancelDemo = useCallback(() => {
    const run = demoRunRef.current;
    if (!run) return;
    run.cancelled = true;
    demoRunRef.current = null;
    for (const id of run.timers) window.clearTimeout(id);
    run.timers.clear();
    for (const resolve of run.resolvers) resolve();
    run.resolvers.clear();
  }, []);

  // Subscribe to transcript events from the main process (one subscription for the app lifetime).
  useEffect(() => {
    const off = window.vnote.stt.onEvent((ev) => {
      if (ev.type === 'status') {
        if (ev.channelId === 'mic' || ev.channelId === 'system') {
          setChannelStatus(ev.channelId, ev.status);
          if (ev.status === 'reconnecting' || ev.status === 'closed') {
            // The session lost its stream; an unfinished partial turn from the old socket
            // will never receive its endpoint, so drop it from the transcript.
            setTurns((prev) => prev.filter((t) => !(t.status === 'partial' && t.channelId === ev.channelId)));
          }
        } else if (ev.status === 'live') {
          setChannelStatus('mic', 'live');
          setChannelStatus('system', 'live');
        }
      } else if (ev.type === 'update' || ev.type === 'commit') {
        // While paused (or with that source turned off) ignore stray partials from a flush;
        // finals still land normally.
        if (ev.type === 'update' && (pausedRef.current || !channelEnabledRef.current[ev.turn.channel])) return;
        if (ev.type === 'commit') setChannelStatus(ev.turn.channel, 'live');
        setTurns((prev) => upsertTurn(prev, ev.turn));
      } else if (ev.type === 'audio') {
        // Per-application system capture streamed from the main process.
        if (ev.channelId !== 'system' || pausedRef.current || !channelEnabledRef.current.system) return;
        const chunk = ev.chunk instanceof Uint8Array ? ev.chunk : new Uint8Array(ev.chunk as ArrayBufferLike);
        const samples = Math.floor(chunk.byteLength / 2);
        if (samples < 1) return;
        window.vnote.stt.audio('system', chunk);
        const view = new DataView(chunk.buffer, chunk.byteOffset, samples * 2);
        let sum = 0;
        for (let i = 0; i < samples; i++) {
          const v = view.getInt16(i * 2, true) / 32768;
          sum += v * v;
        }
        updateLevel('system', rmsToLevel(Math.sqrt(sum / samples)));
      } else if (ev.type === 'error') {
        setSessionError(ev.message);
      }
    });
    return off;
  }, [setChannelStatus, setTurns, updateLevel]);

  useEffect(() => {
    if (status !== 'live') return;
    const id = window.setInterval(() => {
      if (!startedAtRef.current) return;
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)));
    }, 500);
    return () => window.clearInterval(id);
  }, [status]);

  const resetToIdle = useCallback(() => {
    capturesRef.current.clear();
    statusRef.current = 'idle';
    modeRef.current = null;
    pausedRef.current = false;
    setPaused(false);
    channelEnabledRef.current = { mic: false, system: false };
    sessionChannelsRef.current = { mic: false, system: false };
    setChannelEnabled({ mic: false, system: false });
    setSessionChannels({ mic: false, system: false });
    setStatus('idle');
    setMode(null);
    setChannelUi(OFF_CHANNELS);
    setLevels({ mic: 0, system: 0 });
  }, []);

  const beginCapture = useCallback(
    async (ch: SttChannelRequest, s: SettingsPublic): Promise<AudioCaptureHandle> => {
      if (ch.channel === 'mic') {
        let stream: MediaStream;
        try {
          stream = await captureMicrophone(s.micDeviceId);
        } catch (err) {
          throw new CaptureError(describeCaptureError(err, 'mic'));
        }
        let pipeline: AudioCaptureHandle;
        try {
          pipeline = await startPcmPipeline(stream, (pcm, rms) => {
            if (pausedRef.current || !channelEnabledRef.current.mic) return;
            window.vnote.stt.audio(ch.channelId, pcm);
            updateLevel('mic', rmsToLevel(rms));
          });
        } catch (err) {
          stream.getTracks().forEach((t) => t.stop());
          throw new CaptureError(`Không khởi tạo được bộ xử lý âm thanh: ${err instanceof Error ? err.message : 'lỗi không xác định'}`);
        }
        return {
          stop: async () => {
            await pipeline.stop();
            stream.getTracks().forEach((t) => t.stop());
          }
        };
      }

      if (s.systemAudioSource === 'app') {
        // The main process captures the selected application (WASAPI process loopback) and
        // streams PCM through stt:event 'audio' messages - no loopback permission/picker needed.
        return { stop: async () => undefined };
      }

      let sys: SystemAudioCapture;
      try {
        sys = await captureSystemAudio();
      } catch (err) {
        throw new CaptureError(describeCaptureError(err, 'system'));
      }
      let pipeline: AudioCaptureHandle;
      try {
        pipeline = await startPcmPipeline(sys.audioStream, (pcm, rms) => {
          if (pausedRef.current || !channelEnabledRef.current.system) return;
          window.vnote.stt.audio(ch.channelId, pcm);
          updateLevel('system', rmsToLevel(rms));
        });
      } catch (err) {
        sys.stopTracks();
        throw new CaptureError(`Không khởi tạo được bộ xử lý âm thanh hệ thống: ${err instanceof Error ? err.message : 'lỗi không xác định'}`);
      }
      return {
        stop: async () => {
          await pipeline.stop();
          sys.stopTracks();
        }
      };
    },
    [updateLevel]
  );

  const startLive = useCallback(async () => {
    if (statusRef.current !== 'idle') return;
    const s = settingsRef.current;
    if (!s) return;
    if (!s.hasRealtimeConfig) {
      const msg =
        s.realtimeProvider === 'soniox'
          ? 'Chưa cấu hình khóa Soniox. Nhập khóa trong Cài đặt để bắt đầu phiên dịch.'
          : s.realtimeProvider === 'openai-stt'
            ? 'Chưa cấu hình đủ OpenAI-compatible STT và bộ dịch. Mở Cài đặt → Phiên dịch realtime để kiểm tra.'
            : 'Engine local hoặc bộ dịch chưa được cấu hình. Mở Cài đặt → Phiên dịch realtime để cài đặt hoặc chọn nguồn khác.';
      setSessionError(msg);
      notifyRef.current(msg, 'error');
      openSettingsRef.current();
      return;
    }
    if (!s.captureMic && !s.captureSystem) {
      notifyRef.current('Hãy chọn ít nhất một nguồn âm thanh: Mic hoặc Hệ thống.', 'error');
      return;
    }

    setSessionError(null);
    statusRef.current = 'starting';
    pausedRef.current = false;
    setPaused(false);
    const initialChannels = { mic: Boolean(s.captureMic), system: Boolean(s.captureSystem) };
    channelEnabledRef.current = initialChannels;
    sessionChannelsRef.current = initialChannels;
    setChannelEnabled(initialChannels);
    setSessionChannels(initialChannels);
    setStatus('starting');
    setElapsedSec(0);
    await beforeStartRef.current('live');
    modeRef.current = 'live';
    setMode('live');
    startedAtRef.current = Date.now();
    setLevels({ mic: 0, system: 0 });
    setChannelUi({
      mic: { status: s.captureMic ? 'connecting' : 'off', level: 0 },
      system: { status: s.captureSystem ? 'connecting' : 'off', level: 0 }
    });

    const channels: SttChannelRequest[] = [];
    if (s.captureMic) channels.push({ channelId: 'mic', channel: 'mic' });
    if (s.captureSystem) channels.push({ channelId: 'system', channel: 'system' });

    const res = await window.vnote.stt.start({
      channels,
      endpointMode: s.endpointMode,
      region: s.sonioxRegion,
      brief: {
        userName: s.userName,
        counterpartName: s.counterpartName,
        contextText: s.contextText,
        glossary: splitGlossary(s.glossaryText)
      }
    });
    if (!res.ok) {
      resetToIdle();
      setSessionError(res.error);
      notifyRef.current(res.error, 'error');
      if (
        res.code === 'missing_key' ||
        res.code === 'local_not_installed' ||
        res.code === 'translator_not_configured' ||
        res.code === 'system_audio_app'
      ) {
        openSettingsRef.current();
      }
      return;
    }

    try {
      for (const ch of channels) {
        const handle = await beginCapture(ch, s);
        capturesRef.current.set(ch.channelId, handle);
        // Stay in "connecting" until the provider reports ready (e.g. WSL vLLM loads its model
        // on the first session, which can take ~30-60 s). Soniox / OpenAI STT / Local emit
        // status "live" from the main process once the connection is actually ready.
      }
    } catch (err) {
      const msg = err instanceof CaptureError ? err.message : 'Không bắt đầu được ghi âm.';
      await stopAllCaptures();
      await window.vnote.stt.stop().catch(() => undefined);
      resetToIdle();
      setSessionError(msg);
      notifyRef.current(msg, 'error');
      return;
    }

    statusRef.current = 'live';
    setStatus('live');
  }, [beginCapture, resetToIdle, setChannelStatus, stopAllCaptures]);

  const finishDemo = useCallback(() => {
    statusRef.current = 'idle';
    modeRef.current = null;
    pausedRef.current = false;
    setPaused(false);
    channelEnabledRef.current = { mic: false, system: false };
    sessionChannelsRef.current = { mic: false, system: false };
    setChannelEnabled({ mic: false, system: false });
    setSessionChannels({ mic: false, system: false });
    setStatus('idle');
    setMode(null);
    setChannelUi(OFF_CHANNELS);
    setLevels({ mic: 0, system: 0 });
    notifyRef.current('Kịch bản demo đã kết thúc. Bạn có thể bấm "Tổng kết cuối" hoặc xuất biên bản.', 'info');
    afterStopRef.current();
  }, []);

  const startDemo = useCallback(async () => {
    if (statusRef.current !== 'idle') return;
    setSessionError(null);
    statusRef.current = 'starting';
    setStatus('starting');
    setElapsedSec(0);
    await beforeStartRef.current('demo');
    modeRef.current = 'demo';
    setMode('demo');
    startedAtRef.current = Date.now();
    setChannelUi({
      mic: { status: 'live', level: 0 },
      system: { status: 'live', level: 0 }
    });
    channelEnabledRef.current = { mic: true, system: true };
    sessionChannelsRef.current = { mic: true, system: true };
    setChannelEnabled({ mic: true, system: true });
    setSessionChannels({ mic: true, system: true });
    statusRef.current = 'live';
    setStatus('live');

    const run: DemoRun = {
      cancelled: false,
      timers: new Set<number>(),
      resolvers: new Set<() => void>(),
      id: Math.random().toString(36).slice(2, 7)
    };
    demoRunRef.current = run;

    const baseSpeed = appInfoRef.current?.demoSpeed ?? (appInfoRef.current?.demoFast ? 0.08 : 1);
    const speed = typeof window.__VNOTE_DEMO_SPEED__ === 'number' ? window.__VNOTE_DEMO_SPEED__ : baseSpeed;
    const chunkSize = speed < 0.3 ? 14 : 5;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        if (run.cancelled) {
          resolve();
          return;
        }
        const done = () => {
          run.resolvers.delete(done);
          resolve();
        };
        const id = window.setTimeout(() => {
          run.timers.delete(id);
          done();
        }, Math.max(1, ms));
        run.timers.add(id);
        run.resolvers.add(done);
      });

    void (async () => {
      for (let i = 0; i < DEMO_SCRIPT.length; i++) {
        if (run.cancelled) return;
        const spec = DEMO_SCRIPT[i];
        const id = `demo-${run.id}-${i + 1}`;
        const channelId = `demo-${spec.channel}`;
        const startedAt = Date.now();
        const targetLang = spec.sourceLang === 'vi' ? 'en' : 'vi';
        const base = {
          id,
          channelId,
          channel: spec.channel,
          speaker: spec.speaker,
          sourceLang: spec.sourceLang,
          targetLang,
          startedAt
        } as const;
        const other: TurnChannel = spec.channel === 'mic' ? 'system' : 'mic';

        let shown = '';
        while (shown.length < spec.original.length) {
          if (run.cancelled) return;
          shown = spec.original.slice(0, Math.min(spec.original.length, shown.length + chunkSize));
          setTurns((prev) => upsertTurn(prev, { ...base, original: shown, translation: '', status: 'partial' }));
          setLevels((prev) => ({ ...prev, [spec.channel]: 0.32 + Math.random() * 0.58, [other]: 0.04 }));
          await sleep(48 * speed + 6);
        }
        await sleep(240 * speed + 10);

        let shownTr = '';
        while (shownTr.length < spec.translation.length) {
          if (run.cancelled) return;
          shownTr = spec.translation.slice(0, Math.min(spec.translation.length, shownTr.length + chunkSize));
          setTurns((prev) => upsertTurn(prev, { ...base, original: spec.original, translation: shownTr, status: 'partial' }));
          await sleep(40 * speed + 6);
        }
        setLevels({ mic: 0.05, system: 0.05 });
        await sleep(620 * speed + 15);
        if (run.cancelled) return;
        setTurns((prev) =>
          upsertTurn(prev, {
            ...base,
            original: spec.original,
            translation: spec.translation,
            status: 'final',
            endedAt: Date.now()
          })
        );
        await sleep(480 * speed + 12);
      }
      if (run.cancelled || demoRunRef.current !== run) return;
      demoRunRef.current = null;
      finishDemo();
    })();
  }, [finishDemo, setTurns]);

  /**
   * Temporarily stops sending audio to the provider without ending the meeting:
   * capture stays open, the current utterance is flushed (when supported) and pills show "tạm dừng".
   */
  const pause = useCallback(() => {
    if (statusRef.current !== 'live' || modeRef.current !== 'live' || pausedRef.current) return;
    pausedRef.current = true;
    setPaused(true);
    setLevels({ mic: 0, system: 0 });
    lastLevelAtRef.current = { mic: 0, system: 0 };
    // Drop the unfinished partial turn; flushing the provider may still turn it into a final.
    setTurns((prev) => prev.filter((t) => t.status === 'final'));
    void window.vnote.stt.flush().catch(() => undefined);
  }, [setTurns]);

  const resume = useCallback(() => {
    if (statusRef.current !== 'live' || !pausedRef.current) return;
    pausedRef.current = false;
    setPaused(false);
  }, []);

  /**
   * Turns one source (mic/system) on or off while the session keeps running. Capture stays open,
   * audio for that channel stops (the current utterance is flushed by the main process) and resumes
   * instantly when turned back on. Only channels included when the session started can be toggled.
   */
  const toggleLiveChannel = useCallback(
    (channel: TurnChannel) => {
      if (statusRef.current !== 'live' || modeRef.current !== 'live') return;
      if (!sessionChannelsRef.current[channel]) return;
      const next = !channelEnabledRef.current[channel];
      const updated = { ...channelEnabledRef.current, [channel]: next };
      channelEnabledRef.current = updated;
      setChannelEnabled(updated);
      if (next) {
        void window.vnote.stt.channel(channel, true).catch(() => undefined);
        return;
      }
      setLevels((prev) => ({ ...prev, [channel]: 0 }));
      // Drop the unfinished partial of the channel being switched off.
      setTurns((prev) => prev.filter((t) => !(t.status === 'partial' && t.channel === channel)));
      void window.vnote.stt.channel(channel, false).catch(() => undefined);
    },
    [setTurns]
  );

  const stop = useCallback(async () => {
    if (statusRef.current !== 'live') return;
    statusRef.current = 'stopping';
    pausedRef.current = false;
    setPaused(false);
    setStatus('stopping');
    const wasDemo = modeRef.current === 'demo';
    if (wasDemo) cancelDemo();
    await stopAllCaptures();
    if (!wasDemo) {
      await window.vnote.stt.stop().catch(() => undefined);
    }
    setTurns((prev) => prev.filter((t) => t.status === 'final'));
    statusRef.current = 'idle';
    modeRef.current = null;
    setStatus('idle');
    setMode(null);
    setChannelUi(OFF_CHANNELS);
    channelEnabledRef.current = { mic: false, system: false };
    sessionChannelsRef.current = { mic: false, system: false };
    setChannelEnabled({ mic: false, system: false });
    setSessionChannels({ mic: false, system: false });
    afterStopRef.current();
  }, [cancelDemo, setTurns, stopAllCaptures]);

  // Best-effort cleanup when the window closes.
  useEffect(() => {
    return () => {
      cancelDemo();
      void stopAllCaptures();
    };
  }, [cancelDemo, stopAllCaptures]);

  const liveTurn = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].status === 'partial') return turns[i];
    }
    return null;
  }, [turns]);

  return {
    status,
    mode,
    turns,
    liveTurn,
    levels,
    channelUi,
    sessionError,
    elapsedSec,
    paused,
    channelEnabled,
    sessionChannels,
    startLive,
    startDemo,
    pause,
    resume,
    toggleLiveChannel,
    stop,
    clearError: () => setSessionError(null),
    demoTitle: DEMO_TITLE
  };
}
