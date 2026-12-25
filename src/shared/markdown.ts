import { PRIORITY_LABEL, SUGGESTION_KIND_LABEL, formatDateTime, formatDurationLong, formatDuration, shortLang } from './labels';
import { extractQa } from './qa';
import type { MeetingSnapshot, Turn } from './types';

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function mdEscape(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|>])/g, '\\$1');
}

function relativeClock(turn: Turn, baseMs: number): string {
  const offset = Math.max(0, Math.round((turn.startedAt - baseMs) / 1000));
  return formatDuration(offset);
}

export function meetingToMarkdown(snapshot: MeetingSnapshot): string {
  const title = clean(snapshot.title) || `Biên bản cuộc họp ${formatDateTime(snapshot.createdAt)}`;
  const base = snapshot.createdAt;
  const lines: string[] = [];

  lines.push(`# ${title}`, '');
  lines.push(`- **Thời gian:** ${formatDateTime(snapshot.createdAt)}`);
  lines.push(`- **Thời lượng:** ${formatDurationLong(snapshot.durationSec)}`);
  const people: string[] = [];
  if (snapshot.brief.userName || snapshot.brief.userRole) {
    const role = snapshot.brief.userRole ? ` (${snapshot.brief.userRole})` : '';
    people.push(`${snapshot.brief.userName || 'Bạn'}${role}`);
  }
  if (snapshot.brief.counterpartName) people.push(snapshot.brief.counterpartName);
  if (people.length > 0) lines.push(`- **Thành phần:** ${people.join(' · ')}`);
  lines.push('');

  const a = snapshot.analysis;
  if (a) {
    const viPairs = (primary: string[], vi?: string[]): string[] => {
      const out: string[] = [];
      primary.forEach((p, i) => {
        out.push(`- ${clean(p)}`);
        const v = vi?.[i];
        if (v && clean(v)) out.push(`  - ${clean(v)}`);
      });
      return out;
    };

    lines.push('## Tóm tắt', '', clean(a.summary) || '_Chưa có_', '');
    if (a.summaryVi && clean(a.summaryVi)) lines.push(clean(a.summaryVi), '');

    lines.push('## Điểm chính', '');
    if (a.keyPoints.length === 0) lines.push('_Chưa có_');
    lines.push(...viPairs(a.keyPoints, a.keyPointsVi));
    lines.push('');

    lines.push('## Quyết định', '');
    if (a.decisions.length === 0) lines.push('_Chưa có_');
    lines.push(...viPairs(a.decisions, a.decisionsVi));
    lines.push('');

    lines.push('## Việc cần làm', '');
    if (a.actionItems.length === 0) {
      lines.push('_Chưa có_');
    } else {
      lines.push('| Việc cần làm | Người phụ trách | Hạn |');
      lines.push('| --- | --- | --- |');
      const cell = (text: string) => clean(text).replace(/\|/g, '\\|');
      for (const item of a.actionItems) {
        lines.push(`| ${cell(item.task)} | ${cell(item.owner)} | ${cell(item.deadline)} |`);
        if (clean(item.taskVi ?? '') || clean(item.ownerVi ?? '') || clean(item.deadlineVi ?? '')) {
          lines.push(`| ${cell(item.taskVi ?? '')} | ${cell(item.ownerVi ?? '')} | ${cell(item.deadlineVi ?? '')} |`);
        }
      }
    }
    lines.push('');

    lines.push('## Câu hỏi mở', '');
    if (a.openQuestions.length === 0) lines.push('_Chưa có_');
    lines.push(...viPairs(a.openQuestions, a.openQuestionsVi));
    lines.push('');

    const qa = extractQa(snapshot.turns);
    if (qa.length > 0) {
      lines.push('## Hỏi & đáp', '');
      for (const item of qa) {
        const qText = clean(item.questionTranslation || item.question);
        const qOrig = clean(item.question);
        lines.push(
          `- **Hỏi — ${clean(item.askedBy)}:** ${qText}${item.questionTranslation && item.questionTranslation !== item.question ? ` _(${qOrig})_` : ''}`
        );
        if (item.answers.length === 0) {
          lines.push('  - _Chưa có câu trả lời_');
        }
        for (const answer of item.answers) {
          const aText = clean(answer.translation || answer.text);
          const aOrig = clean(answer.text);
          lines.push(
            `  - **Đáp — ${clean(answer.by)}:** ${aText}${answer.translation && answer.translation !== answer.text ? ` _(${aOrig})_` : ''}`
          );
        }
      }
      lines.push('');
    }

    if (a.suggestions.length > 0) {
      lines.push('## Gợi ý AI', '');
      for (const s of a.suggestions) {
        lines.push(`### ${SUGGESTION_KIND_LABEL[s.kind]} · ${clean(s.title)} _(${PRIORITY_LABEL[s.priority]})_`, '');
        if (clean(s.titleVi ?? '')) lines.push(`**VI:** ${clean(s.titleVi ?? '')}`, '');
        if (clean(s.detail)) lines.push(clean(s.detail), '');
        if (clean(s.detailVi ?? '')) lines.push(`**VI:** ${clean(s.detailVi ?? '')}`, '');
        if (clean(s.sayThis)) {
          lines.push(`> **Có thể nói:** ${clean(s.sayThis)}`, '');
        }
        if (clean(s.sayThisVi ?? '')) {
          lines.push(`> **Có thể nói (VI):** ${clean(s.sayThisVi ?? '')}`, '');
        }
      }
    }
  }

  const finals = snapshot.turns.filter((t) => t.status === 'final');
  lines.push('## Biên bản hội thoại', '');
  if (finals.length === 0) {
    lines.push('_Chưa có nội dung_');
  }
  let previousSpeaker = '';
  for (const t of finals) {
    const speaker = clean(t.speaker) || 'Không rõ';
    const header =
      speaker === previousSpeaker
        ? `_[${relativeClock(t, base)}]_`
        : `**[${relativeClock(t, base)}] ${mdEscape(speaker)}**`;
    lines.push(header);
    lines.push('');
    lines.push(`- **Gốc (${shortLang(t.sourceLang)}):** ${clean(t.original) || '—'}`);
    lines.push(`- **Dịch (${shortLang(t.targetLang)}):** ${clean(t.translation) || '—'}`);
    lines.push('');
    previousSpeaker = speaker;
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
