import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

interface RenameSpeakerDialogProps {
  /** Current label shown on turns (e.g. "Đối tác 1" or the custom name). */
  currentLabel: string;
  /** Existing custom name, or '' when the speaker still uses the automatic label. */
  initialName: string;
  onSave: (name: string) => void;
  onClear: () => void;
  onClose: () => void;
}

/** Small modal to rename a detected speaker. (`window.prompt` is not available in Electron.) */
export function RenameSpeakerDialog({ currentLabel, initialName, onSave, onClear, onClose }: RenameSpeakerDialogProps) {
  const [name, setName] = useState(initialName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = () => {
    const value = name.trim();
    if (!value) return;
    onSave(value);
  };

  return (
    <div
      className="rename-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="rename-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-speaker-title"
        data-testid="rename-speaker-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <header className="rename-head">
          <div className="rename-title">
            <Icon name="users" size={16} />
            <h3 id="rename-speaker-title">Đổi tên người nói</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng hộp thoại đổi tên">
            <Icon name="x" size={15} />
          </button>
        </header>
        <p className="rename-sub">
          Nhãn hiện tại: <strong>{currentLabel}</strong>. Tên mới áp dụng cho mọi lượt của người này, ghi chú AI và file
          Markdown xuất ra.
        </p>
        <label htmlFor="rename-speaker-input">Tên hiển thị</label>
        <input
          ref={inputRef}
          id="rename-speaker-input"
          data-testid="rename-speaker-input"
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          placeholder="vd. Yasin, Micha, Khách hàng…"
          autoComplete="off"
          spellCheck={false}
        />
        <div className="rename-actions">
          {initialName ? (
            <button type="button" className="link-btn" data-testid="rename-speaker-clear" onClick={onClear}>
              Xoá tên (về nhãn tự động)
            </button>
          ) : (
            <span />
          )}
          <span className="rename-actions-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Huỷ
            </button>
            <button type="submit" className="btn btn-primary" data-testid="rename-speaker-save" disabled={!name.trim()}>
              Lưu tên
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}
