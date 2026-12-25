import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { SettingsPublic, Turn, TurnChannel } from '@shared/types';
import type { ChannelUi, SessionMode, SessionStatus } from '../hooks/useAudioSession';
import { CaptionStage } from './CaptionStage';
import { ControlDock } from './ControlDock';
import { Icon } from './Icon';
import { TranscriptFeed } from './TranscriptFeed';

interface MicDevice {
  deviceId: string;
  label: string;
}

interface TranscriptPanelProps {
  status: SessionStatus;
  mode: SessionMode | null;
  turns: Turn[];
  liveTurn: Turn | null;
  levels: Record<TurnChannel, number>;
  channelUi: Record<TurnChannel, ChannelUi>;
  sessionError: string | null;
  paused: boolean;
  channelEnabled: Record<TurnChannel, boolean>;
  sessionChannels: Record<TurnChannel, boolean>;
  settings: SettingsPublic;
  realtimeSummary: string;
  micDevices: MicDevice[];
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onDemo: () => void;
  onDismissError: () => void;
  onOpenSettings: () => void;
  onToggleSource: (channel: TurnChannel) => void;
  onToggleLiveSource: (channel: TurnChannel) => void;
  onChangeMicDevice: (deviceId: string) => void;
  onRenameSpeaker?: (turn: Turn) => void;
}

function pillStatus(
  channel: TurnChannel,
  status: SessionStatus,
  mode: SessionMode | null,
  selected: boolean,
  ui: ChannelUi,
  paused: boolean,
  enabled: boolean
): { text: string; state: 'ready' | 'live' | 'pending' | 'off' | 'error' | 'paused' } {
  if (mode === 'demo') {
    return status === 'live' ? { text: 'mô phỏng', state: 'live' } : { text: 'chưa bật', state: 'off' };
  }
  if (status === 'idle' || status === 'stopping') {
    return selected ? { text: 'sẵn sàng', state: 'ready' } : { text: 'chưa bật', state: 'off' };
  }
  if (status === 'starting') return { text: 'đang kết nối…', state: 'pending' };
  if (status === 'live' && selected && !enabled) return { text: 'đã tắt', state: 'off' };
  if (status === 'live' && paused && selected) return { text: 'tạm dừng', state: 'paused' };
  if (ui.status === 'live') return { text: 'đang nghe', state: 'live' };
  if (ui.status === 'reconnecting') return { text: 'đang nối lại…', state: 'pending' };
  if (ui.status === 'connecting') return { text: 'đang kết nối…', state: 'pending' };
  if (ui.status === 'closed') return { text: 'mất kết nối', state: 'error' };
  return { text: 'chưa bật', state: 'off' };
}

export function TranscriptPanel({
  status,
  mode,
  turns,
  liveTurn,
  levels,
  channelUi,
  sessionError,
  paused,
  channelEnabled,
  sessionChannels,
  settings,
  realtimeSummary,
  micDevices,
  onStart,
  onPause,
  onResume,
  onStop,
  onDemo,
  onDismissError,
  onOpenSettings,
  onToggleSource,
  onToggleLiveSource,
  onChangeMicDevice,
  onRenameSpeaker
}: TranscriptPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  // followRef = auto-scroll to the newest transcript. It only turns off when the USER scrolls up
  // (wheel/touch/key/drag), never because of programmatic scrolling or scroll anchoring — those
  // used to flip the old "at bottom" flag and freeze auto-scroll with "Có nội dung mới".
  const followRef = useRef(true);
  const prevFinalsRef = useRef(0);
  const prevLiveIdRef = useRef<string | null>(null);
  const userScrollAtRef = useRef(0);
  const pointerDownRef = useRef(false);
  const [atBottom, setAtBottom] = useState(true);
  const [hasUnseen, setHasUnseen] = useState(false);

  const pinToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target = el.scrollHeight;
    if (Math.abs(el.scrollTop - (target - el.clientHeight)) > 1) {
      el.scrollTop = target;
    }
  }, []);

  // Whenever the transcript content grows (new card, stage appearing, text wrapping), keep the
  // viewport pinned to the newest turn while auto-follow is on.
  useEffect(() => {
    const inner = innerRef.current;
    const scroller = scrollRef.current;
    if (!inner || !scroller || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (followRef.current) pinToBottom();
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [pinToBottom]);

  // Releasing the mouse anywhere ends a possible scrollbar drag. Only a press that started on
  // the transcript scroller counts as user scrolling — clicks in other panels must not pause
  // auto-follow just because the transcript re-renders within the user-signal window.
  useEffect(() => {
    const onUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      userScrollAtRef.current = performance.now();
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const finalsCount = useMemo(() => turns.reduce((n, t) => n + (t.status === 'final' ? 1 : 0), 0), [turns]);
  const liveId = liveTurn?.id ?? null;
  const liveSig = liveTurn ? `${liveTurn.id}:${liveTurn.original.length}:${liveTurn.translation.length}` : '';
  const scrollToBottom = useCallback(() => {
    followRef.current = true;
    pinToBottom();
    setAtBottom(true);
    setHasUnseen(false);
  }, [pinToBottom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const newFinal = finalsCount > prevFinalsRef.current;
    const liveStarted = liveId !== null && liveId !== prevLiveIdRef.current;
    prevFinalsRef.current = finalsCount;
    prevLiveIdRef.current = liveId;
    if (!newFinal && !liveStarted) return;
    if (followRef.current) {
      requestAnimationFrame(() => {
        if (!followRef.current) return;
        pinToBottom();
        setAtBottom(true);
        setHasUnseen(false);
      });
    } else if (newFinal) {
      setHasUnseen(true);
    }
  }, [finalsCount, liveId, pinToBottom]);

  // Streaming text inside the same live turn also counts as new content.
  useEffect(() => {
    if (!followRef.current || !liveSig) return;
    requestAnimationFrame(() => {
      if (followRef.current) pinToBottom();
    });
  }, [liveSig, pinToBottom]);

  const markUserScroll = useCallback(() => {
    userScrollAtRef.current = performance.now();
  }, []);

  const handlePointerDown = useCallback(() => {
    pointerDownRef.current = true;
    userScrollAtRef.current = performance.now();
  }, []);

  const handleKeyScroll = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
        userScrollAtRef.current = performance.now();
      }
    },
    []
  );

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const now = performance.now();
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < 64) {
      followRef.current = true;
      setAtBottom(true);
      setHasUnseen(false);
      return;
    }
    // Only an explicit user signal (wheel/touch/key, or a pointer held down — this includes
    // dragging the native scrollbar, which reports pointerdown on the scroller) may stop the
    // auto-follow. Scroll events caused by our own pinning or by browser scroll anchoring are
    // ignored, otherwise the transcript silently stops following the meeting.
    const userSignal = pointerDownRef.current || now - userScrollAtRef.current < 700;
    if (userSignal) {
      followRef.current = false;
      setAtBottom(false);
    }
  };

  const micSel = status === 'idle' || status === 'stopping' ? settings.captureMic : mode === 'demo' || channelUi.mic.status !== 'off';
  const sysSel = status === 'idle' || status === 'stopping' ? settings.captureSystem : mode === 'demo' || channelUi.system.status !== 'off';
  const micPill = pillStatus('mic', status, mode, micSel, channelUi.mic, paused, channelEnabled.mic);
  const sysPill = pillStatus('system', status, mode, sysSel, channelUi.system, paused, channelEnabled.system);

  const showSettingsAction = sessionError && /soniox|khóa|cài đặt/i.test(sessionError);

  return (
    <section className="panel transcript-panel" aria-label="Phiên dịch trực tiếp">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2 className="panel-title">Phiên dịch trực tiếp</h2>
          <p className="panel-sub">Việt ↔ English · bản gốc và bản dịch song song</p>
        </div>
        <div className="channel-pills" aria-label="Trạng thái nguồn âm thanh">
          <span className={`status-pill ${micSel ? '' : 'is-off'}`} data-state={micPill.state} data-channel="mic">
            <i className="pill-dot" />
            <Icon name="mic" size={13} />
            <span className="pill-name">Mic</span>
            <span className="pill-status">{micPill.text}</span>
          </span>
          <span className={`status-pill ${sysSel ? '' : 'is-off'}`} data-state={sysPill.state} data-channel="system">
            <i className="pill-dot" />
            <Icon name="monitor" size={13} />
            <span className="pill-name">Hệ thống</span>
            <span className="pill-status">{sysPill.text}</span>
          </span>
        </div>
      </header>

      {sessionError && (
        <div className="alert-banner" role="alert">
          <Icon name="alert" size={16} />
          <span className="alert-text">{sessionError}</span>
          {showSettingsAction && (
            <button type="button" className="btn btn-small btn-secondary" onClick={onOpenSettings}>
              Mở Cài đặt
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onDismissError} aria-label="Đóng thông báo lỗi">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      <div
        className="transcript-scroll"
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={markUserScroll}
        onTouchMove={markUserScroll}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyScroll}
      >
        <div className="transcript-inner" ref={innerRef}>
          <div className="stage-sticky">
            <CaptionStage
              liveTurn={liveTurn}
              status={status}
              mode={mode}
              hasTurns={turns.length > 0}
              hasRealtimeConfig={settings.hasRealtimeConfig}
              realtimeProvider={settings.realtimeProvider}
              paused={paused}
              captureMic={settings.captureMic}
              captureSystem={settings.captureSystem}
              onOpenSettings={onOpenSettings}
            />
          </div>
          <TranscriptFeed turns={turns} onRenameSpeaker={onRenameSpeaker} />
        </div>
      </div>

      {!atBottom && finalsCount > 0 && (
        <button type="button" className="jump-latest" onClick={scrollToBottom}>
          <Icon name="arrowDown" size={14} />
          {hasUnseen ? 'Có nội dung mới' : 'Xuống cuối'}
        </button>
      )}

      <ControlDock
        status={status}
        mode={mode}
        levels={levels}
        channelUi={channelUi}
        captureMic={settings.captureMic}
        captureSystem={settings.captureSystem}
        paused={paused}
        channelEnabled={channelEnabled}
        sessionChannels={sessionChannels}
        realtimeReady={settings.hasRealtimeConfig}
        realtimeSummary={realtimeSummary}
        micDeviceId={settings.micDeviceId}
        micDevices={micDevices}
        onToggleSource={onToggleSource}
        onToggleLiveSource={onToggleLiveSource}
        onChangeMicDevice={onChangeMicDevice}
        onStart={onStart}
        onPause={onPause}
        onResume={onResume}
        onStop={onStop}
        onDemo={onDemo}
        onOpenSettings={onOpenSettings}
      />
    </section>
  );
}
