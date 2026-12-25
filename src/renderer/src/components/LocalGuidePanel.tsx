import { useEffect, useState } from 'react';
import type { LocalGuide } from '@shared/localGuide';
import { Icon } from './Icon';

interface LocalGuidePanelProps {
  guide: LocalGuide;
  distro?: string;
  onClose: () => void;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await window.vnote.app.copyText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard failure
    }
  };
  return (
    <button type="button" className={`copy-btn ${copied ? 'is-copied' : ''}`} onClick={() => void copy()} title="Sao chép lệnh">
      <Icon name={copied ? 'check' : 'copy'} size={12} />
      {copied ? 'Đã chép' : 'Chép'}
    </button>
  );
}

export function LocalGuidePanel({ guide, distro, onClose }: LocalGuidePanelProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="modal-overlay guide-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal guide-modal" role="dialog" aria-modal="true" aria-label={guide.title}>
        <header className="modal-head">
          <div>
            <h2>{guide.title}</h2>
            <p>{guide.note}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng hướng dẫn">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="modal-body guide-body">
          <section className="guide-section">
            <h3>
              <Icon name="monitor" size={15} /> Windows (PowerShell)
            </h3>
            {guide.windows.map((block, i) => (
              <div className="guide-block" key={`w-${i}`}>
                <div className="guide-block-head">
                  <span>{block.title}</span>
                  {block.shell !== 'text' && <CopyButton text={block.code} />}
                </div>
                <pre className="guide-code">{block.code}</pre>
              </div>
            ))}
          </section>

          <section className="guide-section">
            <h3>
              <Icon name="globe" size={15} /> WSL {distro ? `· ${distro}` : ''}
            </h3>
            {guide.wsl.map((block, i) => (
              <div className="guide-block" key={`l-${i}`}>
                <div className="guide-block-head">
                  <span>{block.title}</span>
                  {block.shell !== 'text' && <CopyButton text={block.code} />}
                </div>
                <pre className="guide-code">{block.code}</pre>
              </div>
            ))}
          </section>

          <section className="guide-section">
            <h3>
              <Icon name="link" size={15} /> Kết nối trong VNote
            </h3>
            <div className="guide-connect">
              {guide.connect.map((row, i) => (
                <div className="guide-connect-row" key={i}>
                  <span>{row.label}</span>
                  <code>{row.value}</code>
                </div>
              ))}
            </div>
            <p className="field-hint">
              Sau khi server chạy, chọn đúng engine/Base URL/model ở trên rồi bấm <strong>Kiểm tra kết nối</strong>. VNote cũng có nút cài tự động cho
              engine local (Windows hoặc WSL) nếu bạn không muốn chạy lệnh thủ công.
            </p>
          </section>

          <section className="guide-section">
            <h3>
              <Icon name="trash" size={15} /> Gỡ cài đặt thủ công
            </h3>
            <div className="guide-block">
              <div className="guide-block-head">
                <span>Windows</span>
                <CopyButton text={guide.uninstall.windows} />
              </div>
              <pre className="guide-code">{guide.uninstall.windows}</pre>
            </div>
            <div className="guide-block">
              <div className="guide-block-head">
                <span>WSL</span>
                <CopyButton text={guide.uninstall.wsl} />
              </div>
              <pre className="guide-code">{guide.uninstall.wsl}</pre>
            </div>
          </section>
        </div>
        <footer className="modal-foot">
          <span className="foot-note">Lệnh chỉ mang tính hướng dẫn; VNote không tự chạy các lệnh thủ công này.</span>
          <div className="foot-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
