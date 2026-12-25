import { describe, expect, it } from 'vitest';
import {
  SELECTION_ASK_MARKER,
  SELECTION_TRANSLATE_MARKER,
  buildSelectionAskPrompt,
  buildSelectionTranslatePrompt,
  clampSelectionText,
  resolveSelectionLanguages
} from '../ai/selection';

describe('selection assist prompts', () => {
  it('resolves the translation direction from the selected text and language pair', () => {
    expect(resolveSelectionLanguages('Please review the launch plan by Friday.', { myLanguage: 'vi', counterpartLanguage: 'en' })).toEqual({
      sourceLang: 'en',
      targetLang: 'vi'
    });
    expect(resolveSelectionLanguages('Chúng ta đã thống nhất kế hoạch ra mắt.', { myLanguage: 'vi', counterpartLanguage: 'en' })).toEqual({
      sourceLang: 'vi',
      targetLang: 'en'
    });
    // Counterpart language is Chinese: Chinese selections go to Vietnamese, Vietnamese to Chinese.
    expect(resolveSelectionLanguages('是的，也弹了。', { myLanguage: 'vi', counterpartLanguage: 'zh' })).toEqual({
      sourceLang: 'zh',
      targetLang: 'vi'
    });
    expect(resolveSelectionLanguages('Tôi đồng ý.', { myLanguage: 'vi', counterpartLanguage: 'zh' })).toEqual({
      sourceLang: 'vi',
      targetLang: 'zh'
    });
    // A third language (detected by script) is translated into the user's language.
    expect(resolveSelectionLanguages('Привет, мир', { myLanguage: 'vi', counterpartLanguage: 'en' })).toEqual({
      sourceLang: 'ru',
      targetLang: 'vi'
    });
  });

  it('builds a strict translate-only prompt with real language names', () => {
    const prompt = buildSelectionTranslatePrompt('Please review the plan.', 'en', 'vi');
    expect(prompt.system).toContain(SELECTION_TRANSLATE_MARKER);
    expect(prompt.system).toContain('English (en)');
    expect(prompt.system).toContain('Vietnamese (vi)');
    expect(prompt.system).toContain('Chỉ trả về bản dịch');
    expect(prompt.system).toContain('Không bình luận về bản gốc');
    expect(prompt.user).toContain('"""\nPlease review the plan.\n"""');
  });

  it('builds a context-rich ask prompt with selected text and question', () => {
    const prompt = buildSelectionAskPrompt({
      text: 'Chúng tôi sẽ gửi báo cáo trước thứ Sáu.',
      question: 'Deadline này có rủi ro gì?',
      source: 'suggestions',
      meetingTitle: 'Họp tiến độ Q1',
      meetingSummary: 'Hai bên thống nhất mốc bàn giao.'
    });
    expect(prompt.system).toContain(SELECTION_ASK_MARKER);
    expect(prompt.system).toContain('Gợi ý AI (suggestions)');
    expect(prompt.system).toContain('ngôn ngữ của câu hỏi');
    expect(prompt.user).toContain('- Tiêu đề: Họp tiến độ Q1');
    expect(prompt.user).toContain('- Tóm tắt hiện tại: Hai bên thống nhất mốc bàn giao.');
    expect(prompt.user).toContain('# Đoạn được chọn\n"""\nChúng tôi sẽ gửi báo cáo trước thứ Sáu.\n"""');
    expect(prompt.user).toContain('# Câu hỏi của người dùng\nDeadline này có rủi ro gì?');
  });

  it('falls back to a default question and clamps oversized input', () => {
    const longText = 'A'.repeat(5000);
    const prompt = buildSelectionAskPrompt({ text: longText, question: '   ', source: 'notes', meetingTitle: 'T' });
    expect(prompt.user).not.toContain('A'.repeat(4001));
    expect(prompt.user).toContain('Giải thích đoạn này ngắn gọn');
    expect(clampSelectionText('  hello\r\nworld  ')).toBe('hello\nworld');
  });
});
