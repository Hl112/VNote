import { normalizeLanguageCode, promptLanguage } from '../../shared/languages';
import type { LangCode, TurnChannel } from '../../shared/types';

export interface LanguagePair {
  myLanguage: string;
  counterpartLanguage: string;
}

export const DEFAULT_LANGUAGE_PAIR: LanguagePair = { myLanguage: 'vi', counterpartLanguage: 'en' };

export function normalizePair(pair?: Partial<LanguagePair> | null): LanguagePair {
  const myLanguage = normalizeLanguageCode(pair?.myLanguage) || 'vi';
  let counterpartLanguage = normalizeLanguageCode(pair?.counterpartLanguage) || 'en';
  if (counterpartLanguage === myLanguage) counterpartLanguage = myLanguage === 'en' ? 'vi' : 'en';
  return { myLanguage, counterpartLanguage };
}

/** Normalizes provider language codes/names (`vi`, `vi-VN`, `Vietnamese`, `zh-CN`, `Chinese`, …). */
export function normalizeLang(code: string | null | undefined): LangCode {
  return normalizeLanguageCode(code) || 'other';
}

/** The language expected on a channel from the configured pair. */
export function expectedSourceLang(channel: TurnChannel, pair: Partial<LanguagePair>): string {
  const p = normalizePair(pair);
  return channel === 'mic' ? p.myLanguage : p.counterpartLanguage;
}

/**
 * Chooses the translation target for a turn:
 * - Mic ("Bạn") is translated into the counterpart's language (or my language if the user speaks the counterpart's language).
 * - System ("Đối tác") is translated into my language (or the counterpart's language if the partner speaks my language).
 */
export function resolveTargetLang(
  sourceLang: string | null | undefined,
  channel: TurnChannel,
  pair: Partial<LanguagePair>
): string {
  const p = normalizePair(pair);
  const source = normalizeLanguageCode(sourceLang) || expectedSourceLang(channel, p);
  if (channel === 'mic') return source === p.counterpartLanguage ? p.myLanguage : p.counterpartLanguage;
  return source === p.myLanguage ? p.counterpartLanguage : p.myLanguage;
}

/** Legacy two-language swap (kept for callers that only deal with vi/en). */
export function oppositeLang(lang: string): string {
  const canonical = normalizeLanguageCode(lang) || 'en';
  return canonical === 'vi' ? 'en' : 'vi';
}

const VI_DIACRITIC_RE = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/gi;

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const KANA_RE = /[\u3040-\u30ff\u31f0-\u31ff]/;
const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const THAI_RE = /[\u0e00-\u0e7f]/;
const ARABIC_RE = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/;
const DEVANAGARI_RE = /[\u0900-\u097f]/;
const CYRILLIC_RE = /[\u0400-\u04ff]/;

const VI_WORDS = new Set([
  'khong', 'duoc', 'chung', 'toi', 'cua', 'la', 'va', 'cho', 'nay', 'voi', 'mot', 'nhung', 'se', 'da', 'dang', 'cac',
  'trong', 'khi', 'de', 'tren', 'thi', 'ma', 'neu', 'thi', 'rat', 'can', 'phai', 'xin', 'cam', 'on', 'chao', 'ban',
  'anh', 'chi', 'em', 'ho', 'minh', 'bao', 'gio', 'nhu', 'the', 'nao', 'sao', 'vay', 'nhe', 'a', 'ha', 'roi', 'xong'
]);

const EN_WORDS = new Set([
  'the', 'and', 'is', 'are', 'was', 'were', 'to', 'of', 'we', 'you', 'i', 'that', 'this', 'for', 'with', 'will', 'can',
  'be', 'on', 'at', 'it', 'have', 'has', 'need', 'please', 'thanks', 'thank', 'hello', 'hi', 'yes', 'no', 'not', 'our',
  'your', 'they', 'from', 'by', 'about', 'would', 'could', 'should', 'what', 'when', 'where', 'how', 'why', 'who'
]);

/**
 * Lightweight heuristic for ASR providers that do not return (or return an unusable) language code.
 * Detects scripts first, then Vietnamese diacritics / word lists, and finally falls back to the
 * channel's expected language instead of blindly assuming English.
 */
export function detectSourceLang(text: string, fallback: string = 'en'): string {
  const raw = String(text ?? '');
  const fallbackLang = normalizeLanguageCode(fallback) || 'en';
  if (!raw.trim()) return fallbackLang;
  if (KANA_RE.test(raw)) return 'ja';
  if (HANGUL_RE.test(raw)) return 'ko';
  if (HAN_RE.test(raw)) return 'zh';
  if (THAI_RE.test(raw)) return 'th';
  if (ARABIC_RE.test(raw)) return 'ar';
  if (DEVANAGARI_RE.test(raw)) return 'hi';
  if (CYRILLIC_RE.test(raw)) return 'ru';
  const diacritics = raw.match(VI_DIACRITIC_RE)?.length ?? 0;
  if (diacritics > 0) return 'vi';
  const words = raw
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let vi = 0;
  let en = 0;
  for (const w of words) {
    if (VI_WORDS.has(w)) vi += 1;
    if (EN_WORDS.has(w)) en += 1;
  }
  if (vi > en && vi > 0) return 'vi';
  if (en > vi && en > 0) return 'en';
  return fallbackLang;
}

export function translatorLanguage(lang: string): { name: string; code: string } {
  return promptLanguage(lang);
}
