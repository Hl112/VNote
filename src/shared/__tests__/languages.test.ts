import { describe, expect, it } from 'vitest';
import { langName, shortLang } from '../labels';
import {
  LANGUAGES,
  htmlLang,
  languageDisplayName,
  languageOptionLabel,
  languageShortLabel,
  normalizeLanguageCode,
  promptLanguage
} from '../languages';

describe('shared language catalog', () => {
  it('normalizes codes, regions, names and aliases to canonical codes', () => {
    expect(normalizeLanguageCode('vi')).toBe('vi');
    expect(normalizeLanguageCode('vi-VN')).toBe('vi');
    expect(normalizeLanguageCode('Vietnamese')).toBe('vi');
    expect(normalizeLanguageCode('en-US')).toBe('en');
    expect(normalizeLanguageCode('English')).toBe('en');
    expect(normalizeLanguageCode('zh')).toBe('zh');
    expect(normalizeLanguageCode('zh-CN')).toBe('zh');
    expect(normalizeLanguageCode('zh-TW')).toBe('zh');
    expect(normalizeLanguageCode('zh-Hans')).toBe('zh');
    expect(normalizeLanguageCode('zh-Hant')).toBe('zh');
    expect(normalizeLanguageCode('Chinese')).toBe('zh');
    expect(normalizeLanguageCode('Mandarin')).toBe('zh');
    expect(normalizeLanguageCode('中文')).toBe('zh');
    expect(normalizeLanguageCode('ja-JP')).toBe('ja');
    expect(normalizeLanguageCode('Japanese')).toBe('ja');
    expect(normalizeLanguageCode('Korean')).toBe('ko');
    expect(normalizeLanguageCode('French')).toBe('fr');
    expect(normalizeLanguageCode('German')).toBe('de');
    expect(normalizeLanguageCode('Spanish')).toBe('es');
    expect(normalizeLanguageCode('Russian')).toBe('ru');
    expect(normalizeLanguageCode('Thai')).toBe('th');
    expect(normalizeLanguageCode('')).toBe('');
    expect(normalizeLanguageCode('klingon')).toBe('');
    // Unknown but well-formed 2–3 letter codes are preserved.
    expect(normalizeLanguageCode('yue')).toBe('yue');
    expect(normalizeLanguageCode('xx-YY')).toBe('xx');
  });

  it('provides Vietnamese display names and short labels for any language', () => {
    expect(languageDisplayName('zh')).toBe('Tiếng Trung');
    expect(languageDisplayName('zh-CN')).toBe('Tiếng Trung');
    expect(languageDisplayName('ja')).toBe('Tiếng Nhật');
    expect(languageDisplayName('en')).toBe('English');
    expect(languageDisplayName('')).toBe('Ngôn ngữ khác');
    expect(languageShortLabel('zh')).toBe('ZH');
    expect(languageShortLabel('vi')).toBe('VI');
    expect(languageShortLabel('en')).toBe('EN');
    expect(languageShortLabel('')).toBe('••');
    // Labels used everywhere in the UI (turn cards, markdown export, AI prompt hints).
    expect(shortLang('zh')).toBe('ZH');
    expect(shortLang('ja-JP')).toBe('JA');
    expect(shortLang('other')).toBe('••');
    expect(langName('zh')).toBe('Tiếng Trung');
    expect(langName('other')).toBe('Ngôn ngữ khác');
    expect(htmlLang('zh-CN')).toBe('zh');
    expect(htmlLang('other')).toBeUndefined();
  });

  it('maps languages to English prompt names and codes', () => {
    expect(promptLanguage('zh')).toEqual({ name: 'Chinese', code: 'zh' });
    expect(promptLanguage('vi')).toEqual({ name: 'Vietnamese', code: 'vi' });
    expect(promptLanguage('en')).toEqual({ name: 'English', code: 'en' });
    expect(promptLanguage('ja')).toEqual({ name: 'Japanese', code: 'ja' });
    expect(promptLanguage('ko')).toEqual({ name: 'Korean', code: 'ko' });
    expect(promptLanguage('')).toEqual({ name: 'English', code: 'en' });
    expect(promptLanguage('yue')).toEqual({ name: 'YUE', code: 'yue' });
  });

  it('lists the language catalog with unique codes and defaults vi/en available', () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(expect.arrayContaining(['vi', 'en', 'zh', 'ja', 'ko', 'fr', 'de', 'es', 'ru', 'th']));
    expect(languageOptionLabel(LANGUAGES.find((l) => l.code === 'zh')!)).toBe('Tiếng Trung (ZH)');
  });
});
