import type { KeySource } from '@shared/types';
import { Icon } from '../Icon';

export function KeyStatusChip({
  source,
  hint,
  cleared,
  optional
}: {
  source: KeySource;
  hint: string;
  cleared: boolean;
  optional?: boolean;
}) {
  if (cleared) {
    return (
      <span className="key-chip is-warn">
        <Icon name="trash" size={11} />
        Sẽ xóa khi lưu
      </span>
    );
  }
  if (source === 'settings') {
    return (
      <span className="key-chip is-ok">
        <Icon name="checkCircle" size={11} />
        Đã lưu · {hint}
      </span>
    );
  }
  if (source === 'env') {
    return (
      <span className="key-chip is-ok">
        <Icon name="checkCircle" size={11} />
        Từ biến môi trường ({hint})
      </span>
    );
  }
  if (optional) {
    return (
      <span className="key-chip is-neutral">
        <Icon name="info" size={11} />
        Không bắt buộc
      </span>
    );
  }
  return (
    <span className="key-chip is-missing">
      <Icon name="alert" size={11} />
      Chưa cấu hình
    </span>
  );
}

export function TestLine({ test, testId }: { test: { ok: boolean; message: string } | null | undefined; testId?: string }) {
  if (!test) return null;
  return (
    <div className={`test-result ${test.ok ? 'is-ok' : 'is-err'}`} data-testid={testId}>
      <Icon name={test.ok ? 'checkCircle' : 'alert'} size={14} />
      {test.message}
    </div>
  );
}

export function formatGb(mb: number): string {
  return `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB`;
}
