/**
 * Cleans up translator replies that leak the model's reasoning / instruction echo instead of
 * returning only the translation, e.g.:
 *   The user message is "With the specific information now." I need to translate it to Vietnamese,
 *   output only the translation. "Với thông tin cụ thể ngay giờ."
 * The intended translation is extracted; normal translations are returned unchanged.
 */

const META_PATTERNS: RegExp[] = [
  /\bthe user(?:'s)? message is\b/i,
  /\bthe instruction is\b/i,
  /\bi need to translate\b/i,
  /\bi (?:will|'ll|should|must) translate\b/i,
  /\bwe (?:need|should|will) to translate\b/i,
  /\bhere(?:'s| is) the translation\b/i,
  /\boutput only the translation\b/i,
  /\btranslate it to\b/i,
  /\bthe user wants me to\b/i,
  /\bthe source text is garbled\b/i,
  /\btôi cần dịch\b/i,
  /\bngười dùng muốn\b/i,
  /\bdưới đây là bản dịch\b/i,
  /\b(?:bản dịch|translation)\s*[:：]/i
];

const STARTS_WITH_META =
  /^\s*(?:sure[,.!]?\s*|okay[,.!]?\s*|ok[,.!]?\s*|certainly[,.!]?\s*|of course[,.!]?\s*|dạ[,.!]?\s*|vâng[,.!]?\s*)?(?:the user(?:'s)? message|user message|the instruction|i need to|i will|i'll|i should|we need to|here(?:'s| is) the translation|translation\s*[:：]|bản dịch\s*[:：]|dưới đây là|tôi cần|người dùng muốn|the source text is garbled)/i;

const QUOTE_RE = /"([^"\n]{1,2000})"|“([^”\n]{1,2000})”|「([^」\n]{1,2000})」|«([^»\n]{1,2000})»/g;

function metaScore(text: string): number {
  return META_PATTERNS.reduce((count, re) => count + (re.test(text) ? 1 : 0), 0);
}

function stripFences(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/^\s*```[a-zA-Z0-9_-]*\s*\n?/, '')
    .replace(/\n?```\s*$/, '')
    .trim();
}

function unquote(text: string): string {
  const t = text.trim();
  if (t.length >= 2) {
    const pairs: [string, string][] = [
      ['"', '"'],
      ['“', '”'],
      ["'", "'"],
      ['«', '»'],
      ['「', '」']
    ];
    for (const [open, close] of pairs) {
      if (t.startsWith(open) && t.endsWith(close)) {
        const inner = t.slice(open.length, t.length - close.length).trim();
        // Only unwrap when the quotes wrap the whole text (not two separate quoted sentences).
        if (inner && !inner.includes(close)) return inner;
      }
    }
  }
  return t;
}

interface QuotedChunk {
  text: string;
  start: number;
}

function quotedChunks(text: string): QuotedChunk[] {
  const out: QuotedChunk[] = [];
  QUOTE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = QUOTE_RE.exec(text)) !== null) {
    const value = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (value) out.push({ text: value, start: match.index });
  }
  return out;
}

function lastMetaIndex(text: string): number {
  let last = -1;
  for (const re of META_PATTERNS) {
    const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
    const scan = new RegExp(re.source, flags);
    let m: RegExpExecArray | null;
    while ((m = scan.exec(text)) !== null) {
      last = Math.max(last, m.index + m[0].length);
      if (m.index === scan.lastIndex) scan.lastIndex += 1;
    }
  }
  return last;
}

export function sanitizeTranslationOutput(raw: string): string {
  let text = stripFences(String(raw ?? ''));
  if (!text) return text;

  // A simple label prefix such as "Translation: …" / "Bản dịch: …" around a clean translation.
  const labelMatch = /^\s*(?:translation|bản dịch|dịch)\s*[:：]\s*/i.exec(text);
  if (labelMatch) {
    const rest = text.slice(labelMatch[0].length).trim();
    if (rest && !STARTS_WITH_META.test(rest) && metaScore(rest) === 0) return unquote(rest);
  }

  const meta = STARTS_WITH_META.test(text) || metaScore(text) >= 2;
  if (meta) {
    // Prefer a quoted translation that appears after the last instruction/reasoning phrase.
    const lastMeta = lastMetaIndex(text);
    const chunks = quotedChunks(text).filter((c) => metaScore(c.text) === 0);
    const afterMeta = chunks.filter((c) => c.start >= lastMeta);
    const candidate = afterMeta.length > 0 ? afterMeta[afterMeta.length - 1] : null;
    if (candidate) return unquote(candidate.text);

    // Otherwise drop the meta/instruction sentences and keep whatever translation remains.
    const sentences = text
      .split(/(?<=[.!?…])\s+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const kept = sentences.filter((s) => !STARTS_WITH_META.test(s) && metaScore(s) === 0);
    if (kept.length > 0) return unquote(kept.join(' ').trim());
    // Nothing translatable was found: if the whole answer is one quoted sentence, unwrap it.
    const chunksAll = quotedChunks(text);
    if (chunksAll.length > 0) return unquote(chunksAll[chunksAll.length - 1].text);
    return text;
  }

  text = text.replace(/^\s*(?:translation|bản dịch|dịch)\s*[:：]\s*/i, '').trim();
  return unquote(text) || text;
}
