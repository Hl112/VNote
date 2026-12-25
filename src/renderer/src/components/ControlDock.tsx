import type { TurnChannel } from '@shared/types';
import type { ChannelUi, SessionMode, SessionStatus } from '../hooks/useAudioSession';
import { Icon } from './Icon';

interface MicDevice {
  deviceId: string;
  label: string;
}

interface ControlDockProps {
  status: SessionStatus;
  mode: SessionMode | null;
  levels: Record<TurnChannel, number>;
  channelUi: Record<TurnChannel, ChannelUi>;
  captureMic: boolean;
  captureSystem: boolean;
  paused: boolean;
  /** Per-channel on/off while a live session is running. */
  channelEnabled: Record<TurnChannel, boolean>;
  /** Channels that were opened when the current session started (only those can be toggled live). */
  sessionChannels: Record<TurnChannel, boolean>;
  realtimeReady: boolean;
  realtimeSummary: string;
  micDeviceId: string;
  micDevices: MicDevice[];
  onToggleSource: (channel: TurnChannel) => void;
  onToggleLiveSource: (channel: TurnChannel) => void;
  onChangeMicDevice: (deviceId: string) => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onDemo: () => void;
  onOpenSettings: () => void;
}

const BAR_FACTORS = [0.5, 0.85, 1, 0.65];

function LevelMeter({ level, active }: { level: number; active: boolean }) {
  const lvl = active ? Math.min(1, Math.max(0.06, level)) : 0;
  return (
    <span className={`meter ${active ? 'is-on' : ''}`} aria-hidden="true">
      {BAR_FACTORS.map((factor, i) => (
        <i key={i} style={{ height: `${3 + Math.round(11 * lvl * factor)}px` }} />
      ))}
    </span>
  );
}

export function ControlDock({
  status,
  mode,
  levels,
  channelUi,
  captureMic,
  captureSystem,
  paused,
  channelEnabled,
  sessionChannels,
  realtimeReady,
  realtimeSummary,
  micDeviceId,
  micDevices,
  onToggleSource,
  onToggleLiveSource,
  onChangeMicDevice,
  onStart,
  onPause,
  onResume,
  onStop,
  onDemo,
  onOpenSettings
}: ControlDockProps) {
  const isIdle = status === 'idle';
  const isLive = status === 'live';
  const isStarting = status === 'starting';
  const isStopping = status === 'stopping';

  const isDemo = mode === 'demo';
  const pauseActive = isLive && !isDemo && paused;
  const micOn = isIdle ? captureMic : isDemo || channelEnabled.mic;
  const sysOn = isIdle ? captureSystem : isDemo || channelEnabled.system;
  const micActive = micOn;
  const sysActive = sysOn;
  const micLive = isLive && (isDemo || channelUi.mic.status === 'live');
  const sysLive = isLive && (isDemo || channelUi.system.status === 'live');
  const micCanToggle = isIdle || (!isDemo && Boolean(sessionChannels.mic));
  const sysCanToggle = isIdle || (!isDemo && Boolean(sessionChannels.system));

  const liveStatusHint = (enabled: boolean, status: ChannelUi['status']): string | null => {
    if (isIdle || isDemo) return null;
    if (!enabled) return 'đã tắt';
    if (pauseActive) return 'tạm dừng';
    if (status === 'reconnecting') return 'Đang nối lại…';
    return null;
  };
  const micStatusText = liveStatusHint(micOn, channelUi.mic.status);
  const sysStatusText = liveStatusHint(sysOn, channelUi.system.status);

  const sourceTitle = (channel: TurnChannel, idleText: string): string => {
    if (isIdle) return idleText;
    if (isDemo) return 'Không đổi nguồn khi đang chạy demo';
    if (!sessionChannels[channel]) return 'Nguồn này chưa bật khi bắt đầu phiên — dừng phiên rồi bật lại để sử dụng';
    return channelEnabled[channel]
      ? 'Đang thu — bấm để tắt nguồn này trong phiên (phiên vẫn tiếp tục)'
      : 'Đang tắt — bấm để bật lại nguồn này';
  };
  const handleSourceClick = (channel: TurnChannel) => {
    if (isIdle) onToggleSource(channel);
    else if (!isDemo && sessionChannels[channel]) onToggleLiveSource(channel);
  };

  const selectedDevice = micDeviceId;

  return (
    <div className="dock">
      <div className="dock-main">
        <div className="dock-sources">
          <button
            type="button"
            className={`source-toggle ${micActive ? 'is-active' : ''} ${micLive ? 'is-live' : ''}`}
            data-channel="mic"
            onClick={() => handleSourceClick('mic')}
            disabled={!micCanToggle}
            aria-pressed={isIdle ? captureMic : micOn}
            title={sourceTitle('mic', 'Bật/tắt micro của bạn')}
          >
            <Icon name="mic" size={16} />
            <span className="source-name">Mic</span>
            {micStatusText ? (
              <span className="source-pending">{micStatusText}</span>
            ) : (
              <LevelMeter level={levels.mic} active={micLive && micOn && !pauseActive} />
            )}
          </button>

          <button
            type="button"
            className={`source-toggle ${sysActive ? 'is-active' : ''} ${sysLive ? 'is-live' : ''}`}
            data-channel="system"
            onClick={() => handleSourceClick('system')}
            disabled={!sysCanToggle}
            aria-pressed={isIdle ? captureSystem : sysOn}
            title={sourceTitle('system', 'Bật/tắt âm thanh phát ra từ cuộc họp (loa/tai nghe)')}
          >
            <Icon name="monitor" size={16} />
            <span className="source-name">Hệ thống</span>
            {sysStatusText ? (
              <span className="source-pending">{sysStatusText}</span>
            ) : (
              <LevelMeter level={levels.system} active={sysLive && sysOn && !pauseActive} />
            )}
          </button>

          {isIdle && captureMic && (
            <div className="device-picker" title="Chọn micro">
              <Icon name="chevronDown" size={14} className="device-chevron" />
              <select
                className="device-select"
                value={selectedDevice}
                onChange={(e) => onChangeMicDevice(e.target.value)}
                aria-label="Chọn micro"
              >
                <option value="">Micro mặc định</option>
                {micDevices.map((d, i) => (
                  <option key={d.deviceId || `dev-${i}`} value={d.deviceId}>
                    {d.label || `Micro ${i + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="dock-actions">
          {isLive ? (
            <>
              {mode !== 'demo' && (
                <button
                  type="button"
                  className={`btn btn-pause ${pauseActive ? 'is-paused' : ''}`}
                  data-testid="pause-btn"
                  onClick={paused ? onResume : onPause}
                  title={paused ? 'Tiếp tục ghi âm và dịch' : 'Tạm dừng ghi âm và dịch (không kết thúc cuộc họp)'}
                >
                  <Icon name={paused ? 'play' : 'pause'} size={15} />
                  {paused ? 'Tiếp tục' : 'Tạm dừng'}
                </button>
              )}
              {!paused && (
                <button type="button" className="btn btn-stop btn-main" onClick={onStop} disabled={isStopping}>
                  <Icon name="stop" size={15} />
                  Dừng
                </button>
              )}
              {paused && (
                <button type="button" className="btn btn-stop btn-main" onClick={onStop} disabled={isStopping}>
                  <Icon name="stop" size={15} />
                  Kết thúc
                </button>
              )}
            </>
          ) : (
            <button type="button" className="btn btn-start btn-main" onClick={onStart} disabled={!isIdle}>
              {isStarting ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="play" size={15} />}
              {isStarting ? 'Đang chuẩn bị…' : isStopping ? 'Đang dừng…' : 'Bắt đầu'}
            </button>
          )}
          {isIdle && (
            <button type="button" className="btn btn-demo" onClick={onDemo} title="Chạy kịch bản hội thoại mẫu, không cần khóa API">
              <Icon name="sparkles" size={15} />
              Chạy Demo
            </button>
          )}
        </div>
      </div>

      <div className="dock-hint">
        <span className="hint-item">
          <Icon name="headphones" size={13} />
          Đeo tai nghe khi bật cả hai kênh để mic không thu lọt tiếng đối tác.
        </span>
        {realtimeReady ? (
          <span className="hint-item hint-right">{realtimeSummary}</span>
        ) : (
          <button type="button" className="hint-link" onClick={onOpenSettings}>
            <Icon name="alert" size={13} />
            Chưa cấu hình phiên dịch realtime · Mở Cài đặt
          </button>
        )}
      </div>
    </div>
  );
}
