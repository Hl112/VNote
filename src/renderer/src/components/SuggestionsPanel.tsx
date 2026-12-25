import { useRef, useState } from 'react';
import { PRIORITY_LABEL, SUGGESTION_KIND_LABEL } from '@shared/labels';
import type { MeetingAnalysis, Priority, Suggestion, SuggestionKind } from '@shared/types';
import type { AnalysisMeta } from '../hooks/useAnalysis';
import { Icon, type IconName } from './Icon';
import { SelectionAssist } from './SelectionAssist';

interface SuggestionsPanelProps {
  analysis: MeetingAnalysis | null;
  meetingTitle: string;
  meta: AnalysisMeta;
  aiReady: boolean;
  isDemo: boolean;
  isLive: boolean;
  finalsCount: number;
  onRefresh: () => void;
  onOpenSettings: () => void;
}

const KIND_ICON: Record<SuggestionKind, IconName> = {
  ask: 'messageQuestion',
  answer: 'message',
  clarify: 'helpCircle',
  risk: 'alert',
  follow_up: 'flag',
  insight: 'bulb'
};

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export function SuggestionsPanel({
  analysis,
  meetingTitle,
  meta,
  aiReady,
  isDemo,
  isLive,
  finalsCount,
  onRefresh,
  onOpenSettings
}: SuggestionsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const suggestions: Suggestion[] = analysis
    ? [...analysis.suggestions].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
    : [];
  const disabled = meta.updating || finalsCount === 0;

  const handleCopy = async (key: string, text: string) => {
    if (!text) return;
    try {
      await window.vnote.app.copyText(text);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Clipboard failures are non-fatal; the user can still select the text manually.
    }
  };

  let emptyDescription: string;
  if (meta.updating) {
    emptyDescription = 'Đang đọc hội thoại để tìm điều bạn nên hỏi hoặc nên trả lời…';
  } else if (isDemo) {
    emptyDescription = 'Bấm "Gợi ý ngay" hoặc chờ vài giây để xem các gợi ý mẫu cho cuộc họp demo.';
  } else if (isLive) {
    emptyDescription = 'Khi đối tác đặt câu hỏi hoặc có điểm cần làm rõ, gợi ý hành động sẽ xuất hiện ngay tại đây.';
  } else {
    emptyDescription = 'Bắt đầu cuộc họp để nhận gợi ý câu nên hỏi, câu nên trả lời và các rủi ro cần lưu ý.';
  }

  return (
    <section className="panel suggestions-panel" aria-label="Gợi ý AI">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2 className="panel-title">
            Gợi ý AI
            {suggestions.length > 0 && <span className="title-count">{suggestions.length}</span>}
          </h2>
          <p className="panel-sub">
            {meta.updating ? 'Đang cập nhật gợi ý…' : 'Dành cho bạn · hành động ngay lúc này'}
          </p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="btn btn-small btn-suggest"
            onClick={onRefresh}
            disabled={disabled}
            title="Tạo gợi ý mới từ các lượt hội thoại gần nhất"
          >
            <Icon name="sparkles" size={14} className={meta.updating ? 'spin' : undefined} />
            {meta.updating ? 'Đang nghĩ…' : 'Gợi ý ngay'}
          </button>
        </div>
      </header>

      {meta.updating && <div className="scan-line" aria-hidden="true" />}

      <div className="panel-body suggestions-body" ref={bodyRef}>
        {suggestions.length === 0 ? (
          <div className="suggestions-empty">
            <div className="empty-icon is-amber">
              <Icon name="bulb" size={26} />
            </div>
            <h3>{meta.updating ? 'Đang suy nghĩ…' : 'Chưa có gợi ý'}</h3>
            <p>{emptyDescription}</p>
            {!aiReady && !isDemo && (
              <div className="empty-note">
                <span>Gợi ý AI cần cấu hình nhà cung cấp AI.</span>
                <button type="button" className="link-btn" onClick={onOpenSettings}>
                  Mở Cài đặt
                </button>
              </div>
            )}
            {meta.simulated && suggestions.length === 0 && !meta.updating && finalsCount > 0 && (
              <p className="empty-sub">Chế độ demo sẽ hiển thị gợi ý mô phỏng khi bạn bấm "Gợi ý ngay".</p>
            )}
          </div>
        ) : (
          <div className={`suggestion-list ${meta.updating ? 'is-updating' : ''}`}>
            {meta.simulated && (
              <div className="sim-chip">
                <Icon name="sparkles" size={12} />
                Gợi ý mô phỏng
              </div>
            )}
            {suggestions.map((s, index) => {
              const bilingual = Boolean(s.titleVi || s.detailVi || s.sayThisVi);
              const copyEn = copiedId === s.id;
              const copyVi = copiedId === `${s.id}:vi`;
              return (
                <article
                  key={s.id}
                  className="sugg-card"
                  data-kind={s.kind}
                  data-priority={s.priority}
                  data-bilingual={bilingual ? 'true' : undefined}
                  style={{ animationDelay: `${Math.min(index, 4) * 40}ms` }}
                >
                  <header className="sugg-head">
                    <span className="kind-badge">
                      <Icon name={KIND_ICON[s.kind]} size={13} />
                      {SUGGESTION_KIND_LABEL[s.kind]}
                    </span>
                    <span className={`priority-badge is-${s.priority}`}>
                      {s.priority === 'high' && <Icon name="zap" size={11} />}
                      {PRIORITY_LABEL[s.priority]}
                    </span>
                  </header>
                  <h3 className="sugg-title" lang={s.titleVi ? 'en' : undefined}>
                    {s.title}
                  </h3>
                  {s.titleVi && (
                    <h3 className="sugg-title sugg-vi" lang="vi">
                      {s.titleVi}
                    </h3>
                  )}
                  {s.detail && (
                    <p className="sugg-detail" lang={s.detailVi ? 'en' : undefined}>
                      {s.detail}
                    </p>
                  )}
                  {s.detailVi && (
                    <p className="sugg-detail sugg-vi" lang="vi">
                      {s.detailVi}
                    </p>
                  )}
                  {(s.sayThis || s.sayThisVi) && (
                    <div className="say-box">
                      {s.sayThis && (
                        <div className="say-lang" data-lang={s.sayThisVi ? 'en' : undefined}>
                          <div className="say-head">
                            <span className="say-label">
                              <Icon name="message" size={12} />
                              {s.sayThisVi ? 'Có thể nói · EN' : 'Có thể nói'}
                            </span>
                            <button
                              type="button"
                              className={`copy-btn ${copyEn ? 'is-copied' : ''}`}
                              onClick={() => void handleCopy(s.id, s.sayThis)}
                              title="Sao chép câu gợi ý"
                            >
                              <Icon name={copyEn ? 'check' : 'copy'} size={12} />
                              {copyEn ? 'Đã chép' : 'Chép'}
                            </button>
                          </div>
                          <p className="say-text" lang={s.sayThisVi ? 'en' : undefined}>
                            {s.sayThis}
                          </p>
                        </div>
                      )}
                      {s.sayThisVi && (
                        <div className="say-lang is-vi" data-lang="vi" data-testid="say-vi">
                          <div className="say-head">
                            <span className="say-label">
                              <Icon name="message" size={12} />
                              Có thể nói · VI
                            </span>
                            <button
                              type="button"
                              className={`copy-btn ${copyVi ? 'is-copied' : ''}`}
                              onClick={() => void handleCopy(`${s.id}:vi`, s.sayThisVi ?? '')}
                              title="Sao chép câu gợi ý tiếng Việt"
                            >
                              <Icon name={copyVi ? 'check' : 'copy'} size={12} />
                              {copyVi ? 'Đã chép' : 'Chép'}
                            </button>
                          </div>
                          <p className="say-text" lang="vi">
                            {s.sayThisVi}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            <p className="ai-disclaimer">Gợi ý do AI tạo — hãy kiểm chứng trước khi sử dụng.</p>
          </div>
        )}
      </div>
      <SelectionAssist
        containerRef={bodyRef}
        source="suggestions"
        meetingTitle={meetingTitle}
        meetingSummary={analysis?.summary}
      />
    </section>
  );
}
