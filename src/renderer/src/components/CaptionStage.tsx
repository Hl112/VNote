import { htmlLang } from '@shared/languages';
import { langName, shortLang } from '@shared/labels';
import type { RealtimeProviderId, Turn } from '@shared/types';
import type { SessionMode, SessionStatus } from '../hooks/useAudioSession';
import { Icon } from './Icon';

interface CaptionStageProps {
  liveTurn: Turn | null;
  status: SessionStatus;
  mode: SessionMode | null;
  hasTurns: boolean;
  hasRealtimeConfig: boolean;
  realtimeProvider: RealtimeProviderId;
  paused: boolean;
  captureMic: boolean;
  captureSystem: boolean;
  onOpenSettings: () => void;
}

function PausedCard() {
  return (
    <div className="listening-card is-paused" data-testid="paused-card">
      <div className="paused-icon" aria-hidden="true">
        <Icon name="pause" size={22} />
      </div>
      <div className="listening-text">
        <strong>Đã tạm dừng</strong>
        <span>Không ghi âm và không dịch cho tới khi bạn bấm “Tiếp tục”. Nội dung cuộc họp vẫn được giữ nguyên.</span>
      </div>
    </div>
  );
}

function ListeningCard({ mode }: { mode: SessionMode | null }) {
  return (
    <div className="listening-card">
      <div className="eq eq-lg" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="listening-text">
        <strong>{mode === 'demo' ? 'Đang phát kịch bản demo…' : 'Đang nghe…'}</strong>
        <span>
          {mode === 'demo'
            ? 'Các lượt hội thoại mẫu sẽ lần lượt xuất hiện cùng bản dịch.'
            : 'Nói hoặc để đối tác nói — bản gốc và bản dịch sẽ hiện ngay tại đây.'}
        </span>
      </div>
    </div>
  );
}

function Hero({
  hasRealtimeConfig,
  realtimeProvider,
  captureMic,
  captureSystem,
  onOpenSettings
}: {
  hasRealtimeConfig: boolean;
  realtimeProvider: RealtimeProviderId;
  captureMic: boolean;
  captureSystem: boolean;
  onOpenSettings: () => void;
}) {
  const noSource = !captureMic && !captureSystem;
  const missingText =
    realtimeProvider === 'soniox'
      ? 'Chưa có khóa Soniox. Nhập khóa trong Cài đặt để bắt đầu, hoặc bấm Chạy Demo để xem thử toàn bộ luồng.'
      : realtimeProvider === 'openai-stt'
        ? 'Chưa cấu hình đủ OpenAI-compatible STT và bộ dịch. Mở Cài đặt để nhập endpoint/model hoặc bấm Chạy Demo.'
        : 'Engine local hoặc bộ dịch chưa được cấu hình. Mở Cài đặt để cài engine/chọn nguồn dịch, hoặc bấm Chạy Demo.';
  return (
    <div className="hero">
      <div className="hero-glow" aria-hidden="true" />
      <div className="hero-kicker">
        <Icon name="sparkles" size={14} />
        Phiên dịch realtime · Ghi chú thông minh
      </div>
      <h1 className="hero-title">
        Nói điều bạn muốn.
        <br />
        <span>Hiểu điều đối tác nói.</span>
      </h1>
      <p className="hero-desc">
        VNote lắng nghe cả micro của bạn và âm thanh cuộc họp, dịch Việt ↔ Anh ngay khi câu đang nói, đồng thời
        ghi chú và gợi ý điều nên hỏi tiếp.
      </p>
      <div className="hero-features">
        <div className="hero-feature">
          <span className="hf-icon mic">
            <Icon name="mic" size={16} />
          </span>
          <div>
            <strong>Hai kênh âm thanh</strong>
            <span>Mic của bạn + âm thanh Google Meet, Zoom, Teams</span>
          </div>
        </div>
        <div className="hero-feature">
          <span className="hf-icon translate">
            <Icon name="globe" size={16} />
          </span>
          <div>
            <strong>Dịch hai chiều tức thì</strong>
            <span>Tiếng Việt ↔ English, hiện từng từ khi đang nói</span>
          </div>
        </div>
        <div className="hero-feature">
          <span className="hf-icon notes">
            <Icon name="sparkles" size={16} />
          </span>
          <div>
            <strong>Ghi chú &amp; gợi ý AI</strong>
            <span>Tóm tắt, quyết định, việc cần làm và câu nên nói</span>
          </div>
        </div>
      </div>
      {(!hasRealtimeConfig || noSource) && (
        <div className="hero-callout">
          <Icon name={noSource ? 'alert' : 'info'} size={16} />
          {noSource ? (
            <span>
              Chưa chọn nguồn âm thanh nào. Hãy bật <strong>Mic</strong> hoặc <strong>Hệ thống</strong> ở thanh điều khiển bên dưới.
            </span>
          ) : (
            <span>{missingText}</span>
          )}
          {!hasRealtimeConfig && !noSource && (
            <button type="button" className="btn btn-small btn-secondary" onClick={onOpenSettings}>
              Mở Cài đặt
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function CaptionStage({
  liveTurn,
  status,
  mode,
  hasTurns,
  hasRealtimeConfig,
  realtimeProvider,
  paused,
  captureMic,
  captureSystem,
  onOpenSettings
}: CaptionStageProps) {
  if (status === 'live' && paused) {
    return <PausedCard />;
  }

  if (liveTurn) {
    const listening = liveTurn;
    return (
      <div className="stage" data-channel={listening.channel}>
        <div className="stage-top">
          <span className="speaker-chip" data-channel={listening.channel}>
            <Icon name={listening.channel === 'mic' ? 'mic' : 'monitor'} size={14} />
            {listening.speaker}
          </span>
          <span className="dir-chip" aria-label={`Dịch từ ${langName(listening.sourceLang)} sang ${langName(listening.targetLang)}`}>
            {shortLang(listening.sourceLang)}
            <Icon name="arrowRight" size={13} />
            {shortLang(listening.targetLang)}
          </span>
          <span className="stage-speaking">
            <span className="eq eq-xs" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            Đang nói
          </span>
        </div>
        <p className="stage-original" lang={htmlLang(listening.sourceLang)}>
          {listening.original || '…'}
          <span className="typing-caret" aria-hidden="true" />
        </p>
        <div className="stage-divider">
          <span>{langName(listening.targetLang)} · bản dịch trực tiếp</span>
        </div>
        <p className="stage-translation" lang={htmlLang(listening.targetLang)}>
          {listening.translation ? (
            listening.translation
          ) : (
            <span className="translating">
              <span className="dot-bounce" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              Đang dịch…
            </span>
          )}
        </p>
      </div>
    );
  }

  if (status === 'live') {
    return <ListeningCard mode={mode} />;
  }

  if (status === 'starting' || status === 'stopping') {
    return (
      <div className="listening-card is-pending">
        <span className="spinner" aria-hidden="true" />
        <div className="listening-text">
          <strong>{status === 'starting' ? 'Đang chuẩn bị phiên dịch…' : 'Đang kết thúc phiên…'}</strong>
          <span>{status === 'starting' ? 'Kết nối nhà cung cấp phiên dịch và mở nguồn âm thanh.' : 'Chốt những câu cuối cùng và lưu cuộc họp.'}</span>
        </div>
      </div>
    );
  }

  if (hasTurns) return null;

  return (
    <Hero
      hasRealtimeConfig={hasRealtimeConfig}
      realtimeProvider={realtimeProvider}
      captureMic={captureMic}
      captureSystem={captureSystem}
      onOpenSettings={onOpenSettings}
    />
  );
}
