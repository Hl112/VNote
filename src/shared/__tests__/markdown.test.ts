import { describe, expect, it } from 'vitest';
import { meetingToMarkdown } from '../markdown';
import type { MeetingSnapshot } from '../types';

function makeSnapshot(overrides: Partial<MeetingSnapshot> = {}): MeetingSnapshot {
  const start = new Date(2026, 11, 25, 14, 30, 0).getTime();
  return {
    id: 'm-test-abc123',
    title: 'Họp tiến độ Q1',
    createdAt: start,
    updatedAt: start + 600_000,
    durationSec: 754,
    brief: { userName: 'An', userRole: 'Product Manager', counterpartName: 'Alex — Northwind' },
    isDemo: false,
    analysis: {
      summary: 'Hai bên thống nhất tiến độ ra mắt.',
      keyPoints: ['Báo cáo bảo mật ngày 08/01.', 'Launch review ngày 15/01.'],
      decisions: ['Thí điểm 10% người dùng tại TP.HCM.'],
      actionItems: [{ task: 'Gửi báo cáo bảo mật', owner: 'Bạn', deadline: '08/01' }],
      openQuestions: ['Hoàn tiền VND có thuộc giai đoạn hai?'],
      suggestions: [
        {
          id: 's1',
          kind: 'answer',
          priority: 'high',
          title: 'Trả lời về hoàn tiền VND',
          detail: 'Đối tác đang chờ câu trả lời.',
          sayThis: "I'll check with engineering and get back by Friday."
        },
        {
          id: 's2',
          kind: 'risk',
          priority: 'medium',
          title: 'Rủi ro tiến độ',
          detail: 'Báo cáo trễ sẽ ảnh hưởng launch review.',
          sayThis: ''
        }
      ]
    },
    turns: [
      {
        id: 't1',
        channelId: 'system',
        channel: 'system',
        speaker: 'Đối tác',
        sourceLang: 'en',
        targetLang: 'vi',
        original: 'When is the launch review?',
        translation: 'Khi nào buổi đánh giá ra mắt diễn ra?',
        startedAt: start + 5_000,
        status: 'final'
      },
      {
        id: 't2',
        channelId: 'mic',
        channel: 'mic',
        speaker: 'Bạn',
        sourceLang: 'vi',
        targetLang: 'en',
        original: 'Ngày 15 tháng 1.',
        translation: 'On January 15th.',
        startedAt: start + 65_000,
        status: 'final'
      },
      {
        id: 't3',
        channelId: 'mic',
        channel: 'mic',
        speaker: 'Bạn',
        sourceLang: 'vi',
        targetLang: 'en',
        original: 'Đang nói dở',
        translation: '',
        startedAt: start + 70_000,
        status: 'partial'
      }
    ],
    ...overrides
  };
}

describe('meetingToMarkdown', () => {
  it('renders notes, suggestions and finalized transcript only', () => {
    const md = meetingToMarkdown(makeSnapshot());
    expect(md).toContain('# Họp tiến độ Q1');
    expect(md).toContain('**Thời lượng:** 12 phút 34 giây');
    expect(md).toContain('**Thành phần:** An (Product Manager) · Alex — Northwind');
    expect(md).toContain('## Tóm tắt');
    expect(md).toContain('Hai bên thống nhất tiến độ ra mắt.');
    expect(md).toContain('- Báo cáo bảo mật ngày 08/01.');
    expect(md).toContain('- Thí điểm 10% người dùng tại TP.HCM.');
    expect(md).toContain('| Việc cần làm | Người phụ trách | Hạn |');
    expect(md).toContain('| Gửi báo cáo bảo mật | Bạn | 08/01 |');
    expect(md).toContain('- Hoàn tiền VND có thuộc giai đoạn hai?');
    expect(md).toContain('### Nên trả lời · Trả lời về hoàn tiền VND _(Ưu tiên cao)_');
    expect(md).toContain('> **Có thể nói:** I\'ll check with engineering and get back by Friday.');
    expect(md).toContain('### Rủi ro · Rủi ro tiến độ _(Trung bình)_');
    expect(md).toContain('**[00:05] Đối tác**');
    expect(md).toContain('- **Gốc (EN):** When is the launch review?');
    expect(md).toContain('- **Dịch (VI):** Khi nào buổi đánh giá ra mắt diễn ra?');
    expect(md).toContain('**[01:05] Bạn**');
    expect(md).toContain('- **Gốc (VI):** Ngày 15 tháng 1.');
    // Partial turn must not leak into the exported transcript.
    expect(md).not.toContain('Đang nói dở');
  });

  it('handles missing title, analysis and empty lists', () => {
    const md = meetingToMarkdown(
      makeSnapshot({ title: '', analysis: null, turns: [], brief: { userName: '', userRole: '', counterpartName: '' } })
    );
    expect(md).toMatch(/^# Biên bản cuộc họp 25\/12\/2026 14:30/);
    expect(md).toContain('## Biên bản hội thoại');
    expect(md).toContain('_Chưa có nội dung_');
    expect(md).not.toContain('## Tóm tắt');

    const emptyAnalysis = meetingToMarkdown(
      makeSnapshot({
        analysis: {
          summary: '',
          keyPoints: [],
          decisions: [],
          actionItems: [],
          openQuestions: [],
          suggestions: []
        }
      })
    );
    expect(emptyAnalysis).toContain('## Điểm chính\n\n_Chưa có_');
    expect(emptyAnalysis).toContain('## Việc cần làm\n\n_Chưa có_');
    expect(emptyAnalysis).not.toContain('## Gợi ý AI');
  });

  it('exports bilingual (EN + VI) notes and suggestions', () => {
    const md = meetingToMarkdown(
      makeSnapshot({
        analysis: {
          summary: 'We aligned on the launch plan.',
          summaryVi: 'Chúng tôi đã thống nhất kế hoạch ra mắt.',
          keyPoints: ['Security report is due Friday'],
          keyPointsVi: ['Báo cáo bảo mật đến hạn thứ Sáu'],
          decisions: [],
          actionItems: [
            { task: 'Send the security report', owner: 'You', deadline: 'Friday', taskVi: 'Gửi báo cáo bảo mật', ownerVi: 'Bạn', deadlineVi: 'Thứ Sáu' }
          ],
          openQuestions: [],
          suggestions: [
            {
              id: 's1',
              kind: 'answer',
              priority: 'high',
              title: 'Confirm the report date',
              titleVi: 'Xác nhận ngày gửi báo cáo',
              detail: 'Confirm the exact date.',
              detailVi: 'Xác nhận ngày chính xác.',
              sayThis: "We'll send it by Friday.",
              sayThisVi: 'Chúng tôi sẽ gửi trước thứ Sáu.'
            }
          ]
        }
      })
    );
    expect(md).toContain('Chúng tôi đã thống nhất kế hoạch ra mắt.');
    expect(md).toContain('- Security report is due Friday\n  - Báo cáo bảo mật đến hạn thứ Sáu');
    expect(md).toContain('| Send the security report | You | Friday |');
    expect(md).toContain('| Gửi báo cáo bảo mật | Bạn | Thứ Sáu |');
    expect(md).toContain('**VI:** Xác nhận ngày gửi báo cáo');
    expect(md).toContain('> **Có thể nói (VI):** Chúng tôi sẽ gửi trước thứ Sáu.');
  });

  it('exports detected Q&A with who asked and who answered', () => {
    const md = meetingToMarkdown(
      makeSnapshot({
        turns: [
          {
            id: 'q1',
            channelId: 'system',
            channel: 'system',
            speaker: 'Đối tác 1',
            sourceLang: 'en',
            targetLang: 'vi',
            original: 'When will you send the report?',
            translation: 'Khi nào bạn gửi báo cáo?',
            startedAt: 1700000001000,
            status: 'final'
          },
          {
            id: 'a1',
            channelId: 'mic',
            channel: 'mic',
            speaker: 'Bạn',
            sourceLang: 'vi',
            targetLang: 'en',
            original: 'Tôi sẽ gửi trước thứ Sáu.',
            translation: 'I will send it by Friday.',
            startedAt: 1700000003000,
            status: 'final'
          },
          {
            id: 'q2',
            channelId: 'system',
            channel: 'system',
            speaker: 'Đối tác 2',
            sourceLang: 'en',
            targetLang: 'vi',
            original: 'Who owns the contingency plan?',
            translation: 'Ai phụ trách kế hoạch dự phòng?',
            startedAt: 1700000006000,
            status: 'final'
          }
        ]
      })
    );
    expect(md).toContain('## Hỏi & đáp');
    expect(md).toContain('- **Hỏi — Đối tác 1:** Khi nào bạn gửi báo cáo? _(When will you send the report?)_');
    expect(md).toContain('  - **Đáp — Bạn:** I will send it by Friday. _(Tôi sẽ gửi trước thứ Sáu.)_');
    expect(md).toContain('- **Hỏi — Đối tác 2:** Ai phụ trách kế hoạch dự phòng? _(Who owns the contingency plan?)_');
    expect(md).toContain('  - _Chưa có câu trả lời_');
  });

  it('escapes pipe characters in action item table cells', () => {
    const md = meetingToMarkdown(
      makeSnapshot({
        analysis: {
          summary: 'x',
          keyPoints: [],
          decisions: [],
          actionItems: [{ task: 'Gửi A | B', owner: 'Bạn', deadline: 'Chưa rõ' }],
          openQuestions: [],
          suggestions: []
        }
      })
    );
    expect(md).toContain('| Gửi A \\| B | Bạn | Chưa rõ |');
  });
});
