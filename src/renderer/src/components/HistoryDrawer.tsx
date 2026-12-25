import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, formatDuration } from '@shared/labels';
import type { MeetingSnapshot, MeetingSummary } from '@shared/types';
import type { Notify } from '../hooks/useAudioSession';
import { Icon } from './Icon';

interface HistoryDrawerProps {
  currentId: string;
  sessionActive: boolean;
  onClose: () => void;
  onOpen: (snapshot: MeetingSnapshot) => void;
  onExport: (snapshot: MeetingSnapshot) => void;
  notify: Notify;
}

export function HistoryDrawer({ currentId, sessionActive, onClose, onOpen, onExport, notify }: HistoryDrawerProps) {
  const [items, setItems] = useState<MeetingSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setError(null);
    try {
      const res = await window.vnote.meetings.list();
      if (res.ok) setItems(res.data);
      else {
        setError(res.error);
        setItems([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được lịch sử.');
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleOpen = async (id: string) => {
    setBusyId(id);
    try {
      const res = await window.vnote.meetings.load(id);
      if (res.ok) {
        onOpen(res.data);
        onClose();
      } else {
        notify(res.error, 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (id: string) => {
    setBusyId(id);
    try {
      const res = await window.vnote.meetings.load(id);
      if (res.ok) onExport(res.data);
      else notify(res.error, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      const res = await window.vnote.meetings.remove(id);
      if (res.ok) {
        setItems((prev) => (prev ? prev.filter((x) => x.id !== id) : prev));
        setConfirmId(null);
        notify('Đã xóa cuộc họp.', 'info');
      } else {
        notify(res.error, 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="drawer-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Lịch sử cuộc họp">
        <header className="drawer-head">
          <div>
            <h2>Lịch sử cuộc họp</h2>
            <p>Các cuộc họp đã lưu trên máy này</p>
          </div>
          <div className="drawer-head-actions">
            <button type="button" className="icon-btn" onClick={() => void loadList()} title="Làm mới" aria-label="Làm mới lịch sử">
              <Icon name="refresh" size={16} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng lịch sử">
              <Icon name="x" size={18} />
            </button>
          </div>
        </header>

        {sessionActive && (
          <div className="drawer-banner">
            <Icon name="info" size={15} />
            <span>Cuộc họp đang diễn ra. Hãy dừng cuộc họp để mở hoặc xóa cuộc họp khác.</span>
          </div>
        )}

        <div className="drawer-body">
          {items === null && (
            <div className="history-loading">
              <span className="spinner" aria-hidden="true" />
              Đang tải lịch sử…
            </div>
          )}
          {error && (
            <div className="inline-error">
              <Icon name="alert" size={15} />
              <span>{error}</span>
            </div>
          )}
          {items !== null && items.length === 0 && !error && (
            <div className="history-empty">
              <div className="empty-icon">
                <Icon name="folder" size={26} />
              </div>
              <h3>Chưa có cuộc họp nào được lưu</h3>
              <p>Khi bạn dừng một cuộc họp hoặc bấm "Lưu", biên bản sẽ xuất hiện tại đây để xem lại và xuất Markdown.</p>
            </div>
          )}

          {items !== null && items.length > 0 && (
            <div className="history-list">
              {items.map((item) => {
                const active = item.id === currentId;
                const busy = busyId === item.id;
                const confirming = confirmId === item.id;
                return (
                  <article key={item.id} className={`history-item ${active ? 'is-current' : ''}`}>
                    <div className="history-top">
                      <h3>{item.title || 'Cuộc họp chưa đặt tên'}</h3>
                      {item.isDemo && <span className="tag">Demo</span>}
                      {active && <span className="tag is-current">Đang mở</span>}
                    </div>
                    <div className="history-meta">
                      <span>
                        <Icon name="clock" size={12} />
                        {formatDateTime(item.updatedAt)}
                      </span>
                      <span>
                        <Icon name="history" size={12} />
                        {formatDuration(item.durationSec)}
                      </span>
                      <span>
                        <Icon name="message" size={12} />
                        {item.turnCount} lượt
                      </span>
                    </div>
                    {item.summary && <p className="history-summary">{item.summary}{item.summary.length >= 180 ? '…' : ''}</p>}
                    <div className="history-actions">
                      {confirming ? (
                        <>
                          <span className="confirm-text">Xóa vĩnh viễn?</span>
                          <button
                            type="button"
                            className="btn btn-small btn-danger"
                            onClick={() => void handleDelete(item.id)}
                            disabled={busy}
                          >
                            {busy ? 'Đang xóa…' : 'Xóa'}
                          </button>
                          <button type="button" className="btn btn-small btn-ghost" onClick={() => setConfirmId(null)} disabled={busy}>
                            Hủy
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-small btn-secondary"
                            onClick={() => void handleOpen(item.id)}
                            disabled={sessionActive || busy || busyId !== null}
                          >
                            Mở
                          </button>
                          <button
                            type="button"
                            className="btn btn-small btn-ghost"
                            onClick={() => void handleExport(item.id)}
                            disabled={busy || busyId !== null}
                            title="Xuất biên bản Markdown"
                          >
                            <Icon name="download" size={14} />
                            Xuất .md
                          </button>
                          <button
                            type="button"
                            className="icon-btn is-danger"
                            onClick={() => setConfirmId(item.id)}
                            disabled={sessionActive || busy || busyId !== null}
                            title="Xóa cuộc họp"
                            aria-label="Xóa cuộc họp"
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <footer className="drawer-foot">
          <Icon name="shield" size={13} />
          Dữ liệu được lưu cục bộ trên máy của bạn.
        </footer>
      </aside>
    </div>
  );
}
