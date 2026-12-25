import { formatDuration } from '@shared/labels';
import type { SessionMode, SessionStatus } from '../hooks/useAudioSession';
import { Icon } from './Icon';

interface TopBarProps {
  title: string;
  onTitleChange: (value: string) => void;
  status: SessionStatus;
  mode: SessionMode | null;
  elapsedSec: number;
  saveState: 'idle' | 'saved';
  canExport: boolean;
  onSave: () => void;
  onExport: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  onNew: () => void;
  newDisabled: boolean;
}

export function TopBar({
  title,
  onTitleChange,
  status,
  mode,
  elapsedSec,
  saveState,
  canExport,
  onSave,
  onExport,
  onOpenHistory,
  onOpenSettings,
  onNew,
  newDisabled
}: TopBarProps) {
  const isLive = status === 'live';
  const showTimer = isLive || elapsedSec > 0;
  const badgeText = isLive ? (mode === 'demo' ? 'DEMO' : 'LIVE') : status === 'starting' ? 'ĐANG KẾT NỐI' : status === 'stopping' ? 'ĐANG DỪNG' : '';

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <span>V</span>
        </div>
        <div className="brand-text">
          <div className="brand-name">VNote</div>
          <div className="brand-sub">Realtime Interpreter &amp; Meeting Copilot</div>
        </div>
      </div>

      <div className="topbar-title">
        <input
          className="title-input"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="Đặt tên cuộc họp…"
          maxLength={160}
          aria-label="Tên cuộc họp"
          spellCheck={false}
        />
        {badgeText && (
          <div className={`live-badge ${isLive ? (mode === 'demo' ? 'is-demo' : 'is-live') : 'is-pending'}`}>
            <span className="live-dot" />
            <span>{badgeText}</span>
            {showTimer && <span className="live-timer">{formatDuration(elapsedSec)}</span>}
          </div>
        )}
      </div>

      <nav className="topbar-actions" aria-label="Hành động cuộc họp">
        <button
          type="button"
          className="btn btn-ghost btn-top"
          onClick={onNew}
          disabled={newDisabled}
          title="Cuộc họp mới (cuộc họp hiện tại sẽ được lưu tự động)"
        >
          <Icon name="plus" size={17} />
          <span className="btn-label">Mới</span>
        </button>
        <button type="button" className="btn btn-ghost btn-top" onClick={onOpenHistory} title="Lịch sử cuộc họp">
          <Icon name="history" size={17} />
          <span className="btn-label">Lịch sử</span>
        </button>
        <button type="button" className="btn btn-ghost btn-top" onClick={onSave} title="Lưu cuộc họp (Ctrl+S)">
          <Icon name={saveState === 'saved' ? 'check' : 'save'} size={17} />
          <span className="btn-label">{saveState === 'saved' ? 'Đã lưu' : 'Lưu'}</span>
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-top"
          onClick={onExport}
          disabled={!canExport}
          title="Xuất biên bản Markdown"
        >
          <Icon name="download" size={17} />
          <span className="btn-label">Xuất .md</span>
        </button>
        <span className="topbar-sep" aria-hidden="true" />
        <button type="button" className="btn btn-icon btn-top" onClick={onOpenSettings} title="Cài đặt" aria-label="Cài đặt">
          <Icon name="settings" size={18} />
        </button>
      </nav>
    </header>
  );
}
