import { describe, expect, it } from 'vitest';
import { sanitizeTranslationOutput } from '../realtime/translatorOutput';

describe('sanitizeTranslationOutput', () => {
  it('extracts the final quoted translation from leaked model reasoning (the reported bug)', () => {
    const raw =
      'The user message is "With the specific information now." I need to translate it to Vietnamese, output only the translation. "Với thông tin cụ thể ngay giờ."';
    expect(sanitizeTranslationOutput(raw)).toBe('Với thông tin cụ thể ngay giờ.');
  });

  it('handles common preamble variants and curly quotes', () => {
    expect(sanitizeTranslationOutput('Sure! Here is the translation: "Xin chào mọi người."')).toBe('Xin chào mọi người.');
    expect(sanitizeTranslationOutput('I need to translate it to Vietnamese, output only the translation. “Chúng ta bắt đầu nhé.”')).toBe(
      'Chúng ta bắt đầu nhé.'
    );
    expect(sanitizeTranslationOutput('Translation: Bản dịch thử')).toBe('Bản dịch thử');
    expect(sanitizeTranslationOutput('Bản dịch: Xin chào')).toBe('Xin chào');
  });

  it('drops meta sentences when no quoted translation is present', () => {
    expect(
      sanitizeTranslationOutput(
        'The user message is "Please review the plan." I need to translate it to Vietnamese, output only the translation. Vui lòng xem lại kế hoạch.'
      )
    ).toBe('Vui lòng xem lại kế hoạch.');
  });

  it('unwraps a translation that is entirely quoted and strips code fences', () => {
    expect(sanitizeTranslationOutput('"Xin chào các bạn."')).toBe('Xin chào các bạn.');
    expect(sanitizeTranslationOutput('```\nXin chào các bạn.\n```')).toBe('Xin chào các bạn.');
  });

  it('leaves normal translations untouched', () => {
    expect(sanitizeTranslationOutput('Với thông tin cụ thể ngay bây giờ.')).toBe('Với thông tin cụ thể ngay bây giờ.');
    expect(sanitizeTranslationOutput('He said "hello" and left.')).toBe('He said "hello" and left.');
    expect(sanitizeTranslationOutput('The source text is attached to the email.')).toBe('The source text is attached to the email.');
    expect(sanitizeTranslationOutput('Xin chào. Tôi sẽ gửi báo cáo trước thứ Sáu.')).toBe('Xin chào. Tôi sẽ gửi báo cáo trước thứ Sáu.');
  });

  it('keeps a sentence that starts with "Sure" when it is not instruction leakage', () => {
    expect(sanitizeTranslationOutput('Sure, I will send it by Friday.')).toBe('Sure, I will send it by Friday.');
  });

  it('keeps E2E mock markers intact (no label stripping without a colon)', () => {
    expect(sanitizeTranslationOutput('BẢN DỊCH » Cảm ơn Alex, chúng tôi đã xong.')).toBe('BẢN DỊCH » Cảm ơn Alex, chúng tôi đã xong.');
    expect(sanitizeTranslationOutput('CLAUDE DỊCH » When is the launch review?')).toBe('CLAUDE DỊCH » When is the launch review?');
    expect(sanitizeTranslationOutput('LOCAL DỊCH » Xin chào, tôi đã xong.')).toBe('LOCAL DỊCH » Xin chào, tôi đã xong.');
    expect(sanitizeTranslationOutput('DỊCH » 是的，也弹了。')).toBe('DỊCH » 是的，也弹了。');
  });
});
