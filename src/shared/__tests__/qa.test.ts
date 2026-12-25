import { describe, expect, it } from 'vitest';
import { extractQa, isQuestionText } from '../qa';
import type { Turn } from '../types';

function turn(partial: Partial<Turn> & { id: string; original: string }): Turn {
  return {
    channelId: 'system',
    channel: 'system',
    speaker: 'Đối tác',
    sourceLang: 'en',
    targetLang: 'vi',
    translation: '',
    startedAt: 0,
    status: 'final',
    ...partial
  };
}

describe('isQuestionText', () => {
  it('detects English questions with or without a question mark', () => {
    expect(isQuestionText('When will you send the report?')).toBe(true);
    expect(isQuestionText('When will you send the report')).toBe(true);
    expect(isQuestionText('Can you confirm the date')).toBe(true);
    expect(isQuestionText('So, what about the refund')).toBe(true);
    expect(isQuestionText('Do we have the security report')).toBe(true);
    expect(isQuestionText('How much will it cost')).toBe(true);
  });

  it('does not treat normal English statements as questions', () => {
    expect(isQuestionText('I will send the report by Friday.')).toBe(false);
    expect(isQuestionText('The launch review is on January 15th.')).toBe(false);
    expect(isQuestionText('We need to confirm the scope.')).toBe(false);
    expect(isQuestionText('Thanks everyone, talk soon.')).toBe(false);
  });

  it('detects Vietnamese questions including tag questions', () => {
    expect(isQuestionText('Khi nào bạn gửi báo cáo?')).toBe(true);
    expect(isQuestionText('Khi nào bạn gửi báo cáo')).toBe(true);
    expect(isQuestionText('Bạn có hỗ trợ VND không')).toBe(true);
    expect(isQuestionText('Phần việc hôm nay giao cho Yasin, đúng không ạ')).toBe(true);
    expect(isQuestionText('Cho tôi hỏi về tiến độ báo cáo')).toBe(true);
    expect(isQuestionText('Báo cáo gửi trước thứ Sáu.')).toBe(false);
    expect(isQuestionText('Ai cũng đồng ý với kế hoạch này.')).toBe(false);
  });

  it('detects Chinese, Japanese and Korean questions', () => {
    expect(isQuestionText('什么时候发送报告')).toBe(true);
    expect(isQuestionText('你能确认一下吗')).toBe(true);
    expect(isQuestionText('今天下午开会。')).toBe(false);
    expect(isQuestionText('報告はいつ送りますか')).toBe(true);
    expect(isQuestionText('会議は十時です。')).toBe(false);
    expect(isQuestionText('보고서를 보낼 수 있을까')).toBe(true);
    expect(isQuestionText('회의는 열 시입니다.')).toBe(false);
  });
});

describe('extractQa', () => {
  it('records the question with its asker and the answer with its answerer', () => {
    const items = extractQa([
      turn({
        id: 'q1',
        speaker: 'Đối tác 1',
        original: 'When will you send the security report?',
        translation: 'Khi nào bạn gửi báo cáo bảo mật?',
        startedAt: 1000
      }),
      turn({
        id: 'a1',
        channel: 'mic',
        channelId: 'mic',
        speaker: 'Bạn',
        sourceLang: 'vi',
        targetLang: 'en',
        original: 'Tôi sẽ gửi trước thứ Sáu.',
        translation: 'I will send it by Friday.',
        startedAt: 5000
      }),
      turn({
        id: 'a2',
        speaker: 'Đối tác 2',
        original: 'And I will review it the same day.',
        translation: 'Và tôi sẽ xem lại trong cùng ngày.',
        startedAt: 9000
      })
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      questionTurnId: 'q1',
      askedBy: 'Đối tác 1',
      question: 'When will you send the security report?',
      questionTranslation: 'Khi nào bạn gửi báo cáo bảo mật?'
    });
    expect(items[0].answers).toHaveLength(2);
    expect(items[0].answers[0]).toMatchObject({
      turnId: 'a1',
      by: 'Bạn',
      text: 'Tôi sẽ gửi trước thứ Sáu.',
      translation: 'I will send it by Friday.'
    });
    expect(items[0].answers[1]).toMatchObject({ turnId: 'a2', by: 'Đối tác 2' });
  });

  it('keeps an unanswered question open until the next question or time window', () => {
    const items = extractQa([
      turn({ id: 'q1', speaker: 'Bạn', original: 'Ai phụ trách báo cáo bảo mật?', translation: 'Who owns the security report?', startedAt: 1000 }),
      turn({ id: 'q2', speaker: 'Đối tác 1', original: 'Who will review the contingency plan?', translation: 'Ai sẽ xem kế hoạch dự phòng?', startedAt: 4000 })
    ]);
    expect(items).toHaveLength(2);
    expect(items[0].answers).toHaveLength(0);
    expect(items[1].askedBy).toBe('Đối tác 1');
    expect(items[1].answers).toHaveLength(0);
  });

  it('ignores an answer outside the time window and non-final turns', () => {
    const items = extractQa([
      turn({ id: 'q1', speaker: 'Đối tác 1', original: 'Can you confirm the launch date?', startedAt: 1000 }),
      turn({ id: 'p1', speaker: 'Bạn', original: 'Yes, January 15th', startedAt: 3000, status: 'partial' }),
      turn({ id: 'a-late', speaker: 'Bạn', original: 'Yes, January 15th.', startedAt: 200_000 })
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].answers).toHaveLength(0);
  });

  it('lets the asker add detail before the answer and closes once the asker speaks after an answer', () => {
    const items = extractQa([
      turn({ id: 'q1', speaker: 'Đối tác 1', original: 'When is the deadline', startedAt: 1000 }),
      turn({ id: 'q1b', speaker: 'Đối tác 1', original: 'I mean for the security report.', startedAt: 2000 }),
      turn({ id: 'a1', speaker: 'Bạn', original: 'Trước thứ Sáu.', translation: 'By Friday.', startedAt: 4000 }),
      turn({ id: 'close', speaker: 'Đối tác 1', original: 'Great, thank you.', startedAt: 6000 }),
      turn({ id: 'after', speaker: 'Đối tác 2', original: 'I will send the recap.', startedAt: 8000 })
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].answers).toHaveLength(1);
    expect(items[0].answers[0]).toMatchObject({ turnId: 'a1', by: 'Bạn' });
  });

  it('uses the renamed speaker labels from the turns', () => {
    const items = extractQa([
      turn({ id: 'q1', speaker: 'Yasin', original: 'When will the pilot start?', startedAt: 1000 }),
      turn({ id: 'a1', speaker: 'Micha', original: 'It starts on Monday.', startedAt: 3000 })
    ]);
    expect(items[0].askedBy).toBe('Yasin');
    expect(items[0].answers[0].by).toBe('Micha');
  });
});
