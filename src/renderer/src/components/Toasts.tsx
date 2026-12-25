import type { ToastTone } from '../hooks/useAudioSession';
import { Icon } from './Icon';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const TONE_ICON = {
  success: 'checkCircle',
  error: 'alert',
  info: 'info'
} as const;

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast is-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon">
            <Icon name={TONE_ICON[toast.tone]} size={16} />
          </span>
          <span className="toast-message">{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="Đóng thông báo">
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
