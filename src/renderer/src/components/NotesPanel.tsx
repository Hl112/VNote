import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { formatClock, formatRelative } from '@shared/labels';
import { extractQa, type QaItem } from '@shared/qa';
import type { MeetingAnalysis, Turn } from '@shared/types';
import type { AnalysisMeta } from '../hooks/useAnalysis';
import { Icon, type IconName } from './Icon';
import { SelectionAssist } from './SelectionAssist';

interface NotesPanelProps {
  analysis: MeetingAnalysis | null;
  meetingTitle: string;
  turns: Turn[];
  meta: AnalysisMeta;
  aiReady: boolean;
  autoAnalyze: boolean;
  isLive: boolean;
  isDemo: boolean;
  finalsCount: number;
  onToggleAuto: () => void;
  onRefresh: () => void;
  onFinal: () => void;
  onOpenSettings: () => void;
}

function prettyModel(model: string | null): string {
  if (!model) return '';
  if (/opus-5-6/i.test(model)) return 'Claude Opus 5.6';
  if (/opus-5-5/i.test(model)) return 'Claude Opus 5.5';
  if (/sonnet-5-6/i.test(model)) return 'Claude Sonnet 5.6';
  if (/haiku-5-5/i.test(model)) return 'Claude Haiku 5.5';
  return model;
}

function NoteSection({
  icon,
  title,
  count,
  tone,
  children
}: {
  icon: IconName;
  title: string;
  count?: number;
  tone?: 'emerald' | 'amber' | 'sky' | 'violet';
  children: ReactNode;
}) {
  return (
    <section className="note-section" data-tone={tone ?? 'sky'}>
      <h3 className="section-heading">
        <span className="section-icon">
          <Icon name={icon} size={14} />
        </span>
        <span>{title}</span>
        {typeof count === 'number' && <span className="section-count">{count}</span>}
      </h3>
      <div className="section-content">{children}</div>
    </section>
  );
}

/** Question/answer exchanges detected from the finalized transcript (who asked, who answered). */
function QaSection({ items }: { items: QaItem[] }) {
  return (
    <section className="qa-section" data-testid="qa-section" aria-label="Hỏi và đáp">
      <h3 className="section-heading">
        <span className="section-icon">
          <Icon name="messageQuestion" size={14} />
        </span>
        <span>Hỏi &amp; đáp</span>
        <span className="section-count">{items.length}</span>
      </h3>
      <div className="qa-list">
        {items.map((item) => (
          <article
            key={item.id}
            className="qa-item"
            data-testid="qa-item"
            data-status={item.answers.length > 0 ? 'answered' : 'open'}
          >
            <div className="qa-row is-question">
              <div className="qa-meta">
                <span className="qa-badge is-q">Hỏi</span>
                <span className="qa-who" data-testid="qa-asker">
                  {item.askedBy}
                </span>
                <time className="qa-time">{formatClock(item.askedAt)}</time>
              </div>
              <p className="qa-text">{item.questionTranslation || item.question}</p>
              {item.questionTranslation && item.questionTranslation !== item.question && (
                <p className="qa-original">{item.question}</p>
              )}
            </div>
            {item.answers.length === 0 ? (
              <div className="qa-row is-pending">
                <span className="qa-pending">Chưa có câu trả lời</span>
              </div>
            ) : (
              item.answers.map((answer) => (
                <div className="qa-row is-answer" key={answer.turnId}>
                  <div className="qa-meta">
                    <span className="qa-badge is-a">Đáp</span>
                    <span className="qa-who" data-testid="qa-answerer">
                      {answer.by}
                    </span>
                    <time className="qa-time">{formatClock(answer.at)}</time>
                  </div>
                  <p className="qa-text">{answer.translation || answer.text}</p>
                  {answer.translation && answer.translation !== answer.text && (
                    <p className="qa-original">{answer.text}</p>
                  )}
                </div>
              ))
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function EmptyNotes({ aiReady, isDemo, isLive, onOpenSettings }: { aiReady: boolean; isDemo: boolean; isLive: boolean; onOpenSettings: () => void }) {
  return (
    <div className="notes-empty">
      <div className="empty-icon">
        <Icon name="fileText" size={26} />
      </div>
      <h3>Ghi chú sẽ tự hình thành</h3>
      <p>
        {isDemo
          ? 'Bấm "Tổng kết cuối" hoặc chờ vài giây — ghi chú mẫu sẽ xuất hiện khi kịch bản demo diễn ra.'
          : isLive
            ? 'Khi có vài lượt hội thoại, VNote sẽ tự tóm tắt và ghi lại quyết định, việc cần làm, câu hỏi mở.'
            : 'Bắt đầu cuộc họp để VNote lắng nghe, tóm tắt và theo dõi mọi việc cần làm cho bạn.'}
      </p>
      <div className="skeleton-notes" aria-hidden="true">
        <div className="sk-title" />
        <div className="sk-line w90" />
        <div className="sk-line w75" />
        <div className="sk-title" />
        <div className="sk-line w80" />
        <div className="sk-line w60" />
      </div>
      {!aiReady && !isDemo && (
        <button type="button" className="btn btn-small btn-secondary" onClick={onOpenSettings}>
          <Icon name="settings" size={14} />
          Cấu hình nhà cung cấp AI
        </button>
      )}
    </div>
  );
}

export function NotesPanel({
  analysis,
  meetingTitle,
  turns,
  meta,
  aiReady,
  autoAnalyze,
  isLive,
  isDemo,
  finalsCount,
  onToggleAuto,
  onRefresh,
  onFinal,
  onOpenSettings
}: NotesPanelProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const qaItems = useMemo(() => extractQa(turns), [turns]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    setNow(Date.now());
  }, [meta.updatedAt]);

  const newCount = Math.max(0, finalsCount - meta.analyzedCount);
  const disabled = meta.updating || finalsCount === 0;

  let statusText: string;
  if (meta.updating) {
    statusText = meta.updatingKind === 'final' ? 'Đang tổng kết cuộc họp…' : 'Đang phân tích các lượt mới…';
  } else if (meta.updatedAt > 0) {
    statusText = `Cập nhật ${formatRelative(meta.updatedAt, now)}`;
  } else {
    statusText = finalsCount > 0 ? `${finalsCount} lượt đã ghi` : 'Chưa có ghi chú';
  }

  const showConfigBanner = !aiReady && !isDemo;
  const showSimNote = meta.simulated && !meta.error;

  return (
    <section className="panel notes-panel" aria-label="Ghi chú cuộc họp">
      <header className="panel-head">
        <div className="panel-head-text">
          <h2 className="panel-title">Ghi chú cuộc họp</h2>
          <p className="panel-sub">Tóm tắt · Quyết định · Việc cần làm</p>
        </div>
        <div className="panel-head-actions">
          <button
            type="button"
            className="btn btn-icon btn-secondary"
            onClick={onRefresh}
            disabled={disabled}
            title="Cập nhật ghi chú và gợi ý ngay"
            aria-label="Cập nhật ghi chú ngay"
          >
            <Icon name="refresh" size={16} className={meta.updating ? 'spin' : undefined} />
          </button>
        </div>
      </header>

      <div className="notes-toolbar">
        <button
          type="button"
          role="switch"
          aria-checked={autoAnalyze}
          className={`switch ${autoAnalyze ? 'is-on' : ''}`}
          onClick={onToggleAuto}
          title="Tự động cập nhật ghi chú trong khi họp"
        >
          <span className="switch-thumb" />
        </button>
        <div className="toolbar-status">
          <span className={meta.updating ? 'status-strong' : ''}>{statusText}</span>
          {newCount > 0 && !meta.updating && (
            <span className="pending-badge" title="Số lượt hội thoại mới chưa được phân tích">
              {newCount} lượt mới
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-small btn-final"
          onClick={onFinal}
          disabled={disabled}
          title="Tạo bản tổng kết hoàn chỉnh khi kết thúc cuộc họp"
        >
          <Icon name="sparkles" size={14} />
          {meta.updatingKind === 'final' ? 'Đang tổng kết…' : 'Tổng kết cuối'}
        </button>
      </div>

      {meta.updating && <div className="scan-line" aria-hidden="true" />}

      {showConfigBanner && (
        <div className="note-banner">
          <Icon name="info" size={15} />
          <span>Ghi chú và gợi ý AI cần cấu hình nhà cung cấp AI.</span>
          <button type="button" className="link-btn" onClick={onOpenSettings}>
            Mở Cài đặt
          </button>
        </div>
      )}
      {showSimNote && (
        <div className="note-banner is-soft">
          <Icon name="sparkles" size={15} />
          <span>Chế độ demo: ghi chú mô phỏng{!aiReady ? ' (chưa cấu hình AI)' : ''}.</span>
          {!aiReady && (
            <button type="button" className="link-btn" onClick={onOpenSettings}>
              Dùng AI thật
            </button>
          )}
        </div>
      )}
      {meta.error && (
        <div className="inline-error" role="status">
          <Icon name="alert" size={15} />
          <span>{meta.error}</span>
          {finalsCount > 0 && (
            <button type="button" className="link-btn" onClick={onRefresh} disabled={meta.updating}>
              Thử lại
            </button>
          )}
        </div>
      )}

      <div className="panel-body notes-body" ref={bodyRef}>
        {qaItems.length > 0 && <QaSection items={qaItems} />}
        {!analysis ? (
          <EmptyNotes aiReady={aiReady} isDemo={isDemo} isLive={isLive} onOpenSettings={onOpenSettings} />
        ) : (
          <div className={`notes-content ${meta.updating ? 'is-updating' : ''}`}>
            {meta.isFinal && (
              <div className="final-ribbon">
                <Icon name="checkCircle" size={15} />
                Bản tổng kết cuối
              </div>
            )}

            {analysis.summary && (
              <section className="summary-card">
                <div className="section-label">
                  <Icon name="fileText" size={14} />
                  Tóm tắt
                </div>
                <p lang={analysis.summaryVi ? 'en' : undefined}>{analysis.summary}</p>
                {analysis.summaryVi && (
                  <p className="note-vi" lang="vi">
                    {analysis.summaryVi}
                  </p>
                )}
              </section>
            )}

            {analysis.keyPoints.length > 0 && (
              <NoteSection icon="target" title="Điểm chính" count={analysis.keyPoints.length} tone="sky">
                <ul className="note-list">
                  {analysis.keyPoints.map((point, i) => {
                    const vi = analysis.keyPointsVi?.[i];
                    return (
                      <li key={i}>
                        <span lang={vi ? 'en' : undefined}>{point}</span>
                        {vi && (
                          <span className="note-vi" lang="vi">
                            {vi}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </NoteSection>
            )}

            {analysis.decisions.length > 0 && (
              <NoteSection icon="checkCircle" title="Quyết định" count={analysis.decisions.length} tone="emerald">
                <ul className="note-list is-check">
                  {analysis.decisions.map((item, i) => {
                    const vi = analysis.decisionsVi?.[i];
                    return (
                      <li key={i}>
                        <Icon name="check" size={13} />
                        <span>
                          <span lang={vi ? 'en' : undefined}>{item}</span>
                          {vi && (
                            <span className="note-vi" lang="vi">
                              {vi}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </NoteSection>
            )}

            {analysis.actionItems.length > 0 && (
              <NoteSection icon="flag" title="Việc cần làm" count={analysis.actionItems.length} tone="violet">
                <div className="action-list">
                  {analysis.actionItems.map((item, i) => (
                    <div className="action-item" key={i}>
                      <span className="action-check" aria-hidden="true">
                        <Icon name="check" size={11} />
                      </span>
                      <div className="action-main">
                        <p className="action-task" lang={item.taskVi ? 'en' : undefined}>
                          {item.task}
                        </p>
                        {item.taskVi && (
                          <p className="action-task action-task-vi" lang="vi">
                            {item.taskVi}
                            <span className="action-vi-meta">
                              {' '}
                              · {item.ownerVi ?? item.owner} · {item.deadlineVi ?? item.deadline}
                            </span>
                          </p>
                        )}
                        <div className="action-meta">
                          <span className="meta-chip owner">
                            <Icon name="users" size={11} />
                            {item.owner}
                          </span>
                          <span className={`meta-chip deadline ${/chưa rõ|unknown|unclear|tbd/i.test(item.deadline) ? 'is-open' : ''}`}>
                            <Icon name="clock" size={11} />
                            {item.deadline}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </NoteSection>
            )}

            {analysis.openQuestions.length > 0 && (
              <NoteSection icon="helpCircle" title="Câu hỏi mở" count={analysis.openQuestions.length} tone="amber">
                <ul className="note-list is-question">
                  {analysis.openQuestions.map((q, i) => {
                    const vi = analysis.openQuestionsVi?.[i];
                    return (
                      <li key={i}>
                        <span lang={vi ? 'en' : undefined}>{q}</span>
                        {vi && (
                          <span className="note-vi" lang="vi">
                            {vi}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </NoteSection>
            )}

            {!analysis.summary &&
              analysis.keyPoints.length === 0 &&
              analysis.decisions.length === 0 &&
              analysis.actionItems.length === 0 &&
              analysis.openQuestions.length === 0 && (
                <p className="notes-placeholder">Chưa đủ nội dung để tóm tắt. Cuộc họp tiếp tục, ghi chú sẽ được cập nhật.</p>
              )}

            <div className="notes-foot">
              {meta.simulated ? (
                <span>Ghi chú mô phỏng · không gọi AI</span>
              ) : meta.model ? (
                <span title={meta.usage ? `Token: ${meta.usage.inputTokens} vào / ${meta.usage.outputTokens} ra` : undefined}>
                  {prettyModel(meta.model)} · {(meta.elapsedMs / 1000).toFixed(1)}s
                </span>
              ) : null}
            </div>
          </div>
        )}
      </div>
      <SelectionAssist
        containerRef={bodyRef}
        source="notes"
        meetingTitle={meetingTitle}
        meetingSummary={analysis?.summary}
      />
    </section>
  );
}
