import { formatClock, shortLang } from '@shared/labels';
import type { Turn } from '@shared/types';
import { Icon } from './Icon';

interface TranscriptFeedProps {
  turns: Turn[];
  /** Opens the rename dialog for a diarized speaker (turn.speakerId is set). */
  onRenameSpeaker?: (turn: Turn) => void;
}

function speakerIndex(turn: Turn): number | undefined {
  if (!turn.speakerId) return undefined;
  const n = Number(turn.speakerId);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function TranscriptFeed({ turns, onRenameSpeaker }: TranscriptFeedProps) {
  const finals = turns.filter((t) => t.status === 'final');
  if (finals.length === 0) return null;

  return (
    <div className="turn-list" aria-live="polite" aria-label="Lịch sử hội thoại đã dịch">
      {finals.map((turn, index) => (
        <article key={turn.id} className="turn-card" data-channel={turn.channel} style={{ animationDelay: `${Math.min(index, 3) * 30}ms` }}>
          <div className="turn-rail" aria-hidden="true" />
          <div className="turn-body">
            <header className="turn-head">
              {turn.speakerId && onRenameSpeaker ? (
                <button
                  type="button"
                  className="speaker-chip is-editable"
                  data-channel={turn.channel}
                  data-speaker-index={speakerIndex(turn)}
                  data-testid="speaker-chip"
                  title="Bấm để đổi tên người nói"
                  onClick={() => onRenameSpeaker(turn)}
                >
                  <Icon name={turn.channel === 'mic' ? 'mic' : 'monitor'} size={13} />
                  {turn.speaker}
                </button>
              ) : (
                <span className="speaker-chip" data-channel={turn.channel} data-speaker-index={speakerIndex(turn)}>
                  <Icon name={turn.channel === 'mic' ? 'mic' : 'monitor'} size={13} />
                  {turn.speaker}
                </span>
              )}
              <span className="dir-chip">
                {shortLang(turn.sourceLang)}
                <Icon name="arrowRight" size={12} />
                {shortLang(turn.targetLang)}
              </span>
              <time className="turn-time" dateTime={new Date(turn.startedAt).toISOString()}>
                {formatClock(turn.startedAt)}
              </time>
            </header>
            <p className="turn-original" lang={turn.sourceLang === 'vi' ? 'vi' : turn.sourceLang === 'en' ? 'en' : undefined}>
              {turn.original || '…'}
            </p>
            {turn.translation ? (
              <p className="turn-translation" lang={turn.targetLang === 'vi' ? 'vi' : turn.targetLang === 'en' ? 'en' : undefined}>
                {turn.translation}
              </p>
            ) : (
              <p className="turn-translation is-empty">Chưa có bản dịch cho câu này.</p>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}
