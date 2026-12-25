/**
 * Shared language catalog used by the ASR language lock, turn direction resolution,
 * UI labels and translator prompts. Canonical codes are lower-case ISO 639-1 codes.
 */
export interface LanguageInfo {
  code: string;
  /** Vietnamese display name for the UI. */
  displayName: string;
  /** English name used in translator prompts. */
  englishName: string;
  aliases: string[];
}

export const LANGUAGES: LanguageInfo[] = [
  { code: 'vi', displayName: 'Tiếng Việt', englishName: 'Vietnamese', aliases: ['vietnamese', 'vie', 'tiếng việt', 'tieng viet'] },
  { code: 'en', displayName: 'English', englishName: 'English', aliases: ['english', 'eng', 'tiếng anh', 'tieng anh'] },
  {
    code: 'zh',
    displayName: 'Tiếng Trung',
    englishName: 'Chinese',
    aliases: ['chinese', 'cmn', 'zh-cn', 'zh-tw', 'zh-hans', 'zh-hant', 'zh-sg', '中文', 'mandarin', 'tiếng trung', 'tieng trung']
  },
  { code: 'ja', displayName: 'Tiếng Nhật', englishName: 'Japanese', aliases: ['japanese', 'jpn', '日本語', 'tiếng nhật', 'tieng nhat'] },
  { code: 'ko', displayName: 'Tiếng Hàn', englishName: 'Korean', aliases: ['korean', 'kor', '한국어', 'tiếng hàn', 'tieng han'] },
  { code: 'fr', displayName: 'Tiếng Pháp', englishName: 'French', aliases: ['french', 'fra', 'fre', 'français', 'francais', 'tiếng pháp'] },
  { code: 'de', displayName: 'Tiếng Đức', englishName: 'German', aliases: ['german', 'deu', 'ger', 'deutsch', 'tiếng đức'] },
  {
    code: 'es',
    displayName: 'Tiếng Tây Ban Nha',
    englishName: 'Spanish',
    aliases: ['spanish', 'spa', 'español', 'espanol', 'tiếng tây ban nha']
  },
  { code: 'pt', displayName: 'Tiếng Bồ Đào Nha', englishName: 'Portuguese', aliases: ['portuguese', 'por', 'português', 'portugues'] },
  { code: 'it', displayName: 'Tiếng Ý', englishName: 'Italian', aliases: ['italian', 'ita', 'italiano'] },
  { code: 'ru', displayName: 'Tiếng Nga', englishName: 'Russian', aliases: ['russian', 'rus', 'русский'] },
  { code: 'th', displayName: 'Tiếng Thái', englishName: 'Thai', aliases: ['thai', 'tha', 'ไทย'] },
  { code: 'id', displayName: 'Tiếng Indonesia', englishName: 'Indonesian', aliases: ['indonesian', 'ind', 'bahasa indonesia'] },
  { code: 'ms', displayName: 'Tiếng Mã Lai', englishName: 'Malay', aliases: ['malay', 'msa', 'may', 'bahasa melayu'] },
  { code: 'hi', displayName: 'Tiếng Hindi', englishName: 'Hindi', aliases: ['hindi', 'hin', 'हिन्दी', 'हिंदी'] },
  { code: 'ar', displayName: 'Tiếng Ả Rập', englishName: 'Arabic', aliases: ['arabic', 'ara', 'العربية'] },
  { code: 'tr', displayName: 'Tiếng Thổ Nhĩ Kỳ', englishName: 'Turkish', aliases: ['turkish', 'tur', 'türkçe', 'turkce'] },
  { code: 'nl', displayName: 'Tiếng Hà Lan', englishName: 'Dutch', aliases: ['dutch', 'nld', 'dut', 'nederlands'] },
  { code: 'pl', displayName: 'Tiếng Ba Lan', englishName: 'Polish', aliases: ['polish', 'pol', 'polski'] },
  { code: 'uk', displayName: 'Tiếng Ukraina', englishName: 'Ukrainian', aliases: ['ukrainian', 'ukr', 'українська'] },
  { code: 'sv', displayName: 'Tiếng Thụy Điển', englishName: 'Swedish', aliases: ['swedish', 'swe', 'svenska'] }
];

const BY_CODE = new Map<string, LanguageInfo>();
const ALIAS_TO_CODE = new Map<string, string>();

for (const lang of LANGUAGES) {
  BY_CODE.set(lang.code, lang);
  ALIAS_TO_CODE.set(lang.code, lang.code);
  for (const alias of lang.aliases) ALIAS_TO_CODE.set(alias.trim().toLowerCase(), lang.code);
}

export function defaultLanguagePair(): { myLanguage: string; counterpartLanguage: string } {
  return { myLanguage: 'vi', counterpartLanguage: 'en' };
}

/**
 * Normalizes codes/names from ASR providers or settings (`zh-CN`, `Chinese`, `ja-JP`, `Vietnamese`…)
 * into a canonical lower-case code. Unknown non-empty 2–3 letter codes are preserved; otherwise ''.
 */
export function normalizeLanguageCode(input: string | null | undefined): string {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const direct = ALIAS_TO_CODE.get(lower);
  if (direct) return direct;
  const base = lower.split(/[-_]/)[0] ?? '';
  if (base) {
    const mapped = ALIAS_TO_CODE.get(base);
    if (mapped) return mapped;
    if (/^[a-z]{2,3}$/.test(base)) return base;
  }
  return '';
}

export function getLanguage(code: string | null | undefined): LanguageInfo {
  const canonical = normalizeLanguageCode(code);
  if (canonical && BY_CODE.has(canonical)) return BY_CODE.get(canonical) as LanguageInfo;
  const label = canonical ? canonical.toUpperCase() : 'Ngôn ngữ khác';
  return { code: canonical || 'other', displayName: label, englishName: canonical ? canonical.toUpperCase() : 'unknown', aliases: [] };
}

/** Vietnamese display name for settings/aria labels. */
export function languageDisplayName(code: string | null | undefined): string {
  const canonical = normalizeLanguageCode(code);
  if (!canonical) return 'Ngôn ngữ khác';
  const info = BY_CODE.get(canonical);
  return info ? info.displayName : canonical.toUpperCase();
}

/** Short chip label, e.g. `VI`, `EN`, `ZH`. */
export function languageShortLabel(code: string | null | undefined): string {
  const canonical = normalizeLanguageCode(code);
  if (!canonical) return '••';
  return canonical.toUpperCase();
}

/** Language name + code for translator prompts (e.g. `{ name: 'Chinese', code: 'zh' }`). */
export function promptLanguage(code: string | null | undefined): { name: string; code: string } {
  const canonical = normalizeLanguageCode(code);
  if (!canonical) return { name: 'English', code: 'en' };
  const info = BY_CODE.get(canonical);
  if (info) return { name: info.englishName, code: info.code };
  return { name: canonical.toUpperCase(), code: canonical };
}

/** Value for the HTML `lang` attribute, or undefined when unknown. */
export function htmlLang(code: string | null | undefined): string | undefined {
  const canonical = normalizeLanguageCode(code);
  return canonical || undefined;
}

export function languageOptionLabel(lang: LanguageInfo): string {
  return `${lang.displayName} (${lang.code.toUpperCase()})`;
}
