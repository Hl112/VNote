import type { Turn } from './types';

export interface QaAnswer {
  turnId: string;
  /** Speaker label of whoever answered (already includes any custom rename). */
  by: string;
  /** Original text as spoken. */
  text: string;
  /** Translation into the other meeting language, when available. */
  translation: string;
  at: number;
}

export interface QaItem {
  id: string;
  questionTurnId: string;
  /** Speaker label of whoever asked (already includes any custom rename). */
  askedBy: string;
  askedAt: number;
  question: string;
  questionTranslation: string;
  answers: QaAnswer[];
}

const MAX_ANSWER_TURNS = 4;
const ANSWER_WINDOW_MS = 90_000;

const LEADING_FILLER =
  /^(?:(?:ok|okay|so|well|and|but|now|um+|uh+|yeah|yes|right|alright|please|vậy|thế|ừm|ờ|à|thì|vâng|dạ|được|đúng rồi)[,!.\s]+)+/i;

// English: interrogative words / auxiliary + subject at the beginning (ASR often omits "?").
const EN_WH_START = /^(what|who|whom|whose|which|when|where|why|how)\b/i;
const EN_AUX_START =
  /^(can|could|would|will|should|shall|do|does|did|is|are|am|was|were|have|has|had|may|might)\s+(you|we|they|he|she|it|i|the|this|that|there|your|our|his|her|their|anyone|someone|everyone|all|people|any|some)\b/i;

// Vietnamese: interrogative starts/endings; statements like "Ai cũng…" are excluded.
const VI_NON_QUESTION = /^(ai|gì|sao|đâu|bao giờ|khi nào|lúc nào|thế nào|bao nhiêu)\s+(cũng|đều|đó)\b/iu;
const VI_START =
  /^(ai|gì|cái gì|khi nào|bao giờ|lúc nào|ở đâu|đâu|vì sao|tại sao|sao|thế nào|như thế nào|bao nhiêu|mấy|ngày nào|tuần nào|tháng nào|cho (tôi|mình|em|anh|chị) hỏi|có phải|phải không|đúng không|được không)(?=\s|$|[,!?…])/iu;
const VI_TAG_END = /(phải không|đúng không|được không|hả|nhỉ)(?:\s+(?:ạ|nhỉ|hả|vậy|thế|không|à))*\s*[.!…]*$/iu;
const VI_CO_KHONG_END = /(?:^|\s)(có|được|phải|đúng|biết|rồi|xong)(?=\s).+\s(không|chưa)\s*[.!…]*$/iu;

// Chinese / Japanese / Korean questions (often without punctuation).
const ZH_START = /^(什么|怎么|为什么|为啥|哪|谁|几|多少|是否|能不能|可不可以|有没有|是不是|要不要|请问)/;
const ZH_END = /(吗|呢|是不是|对不对|好不好)[。.!]?$/;
const JA_END = /(ですか|ますか|でしょうか|ませんか|か[？?]?$)/u;
const JA_START = /^(何|どこ|いつ|誰|なぜ|どう|どの|どれ|いくつ|いくら)/;
const KO_END = /(까|나요|인가요|할까요|될까요)[?？]?$/u;
const KO_START = /^(뭐|무엇|어디|언제|누구|왜|어떻게|몇|얼마)/;

/**
 * Heuristic question detector for ASR transcript segments (which often have no punctuation).
 * Works for English, Vietnamese, Chinese, Japanese and Korean; "?" always counts.
 */
export function isQuestionText(raw: string): boolean {
  const original = String(raw ?? '').trim();
  if (!original) return false;
  if (/[?？]/.test(original)) return true;
  const text = original.replace(/^["'“”‘’\-–—\s]+/, '').replace(LEADING_FILLER, '').trim();
  if (!text) return false;
  if (EN_WH_START.test(text) || EN_AUX_START.test(text)) return true;
  if (!VI_NON_QUESTION.test(text)) {
    if (VI_START.test(text) || VI_TAG_END.test(text) || VI_CO_KHONG_END.test(text)) return true;
  }
  if (ZH_START.test(text) || ZH_END.test(text)) return true;
  if (JA_START.test(text) || JA_END.test(text)) return true;
  if (KO_START.test(text) || KO_END.test(text)) return true;
  return false;
}

/**
 * Extracts question/answer exchanges from finalized transcript turns:
 * - a detected question starts a record with the asker's speaker label;
 * - following turns from other speakers (within a time window) are recorded as answers
 *   with the answerer's label;
 * - a new question, the asker speaking again after an answer, or the time window closes the record.
 */
export function extractQa(turns: Turn[]): QaItem[] {
  const finals = (turns ?? []).filter(
    (t) => t && t.status === 'final' && Boolean((t.original || '').trim() || (t.translation || '').trim())
  );
  const items: QaItem[] = [];
  let open: { item: QaItem; startAt: number } | null = null;

  for (const turn of finals) {
    const text = (turn.original || turn.translation || '').trim();
    const translation = (turn.translation || '').trim();
    const at = Number.isFinite(turn.startedAt) ? turn.startedAt : 0;

    if (open && at - open.startAt > ANSWER_WINDOW_MS) open = null;

    const isQuestion = isQuestionText(text) || (translation !== text && isQuestionText(translation));
    if (isQuestion) {
      const item: QaItem = {
        id: `qa-${turn.id}`,
        questionTurnId: turn.id,
        askedBy: turn.speaker,
        askedAt: at,
        question: text,
        questionTranslation: translation !== text ? translation : '',
        answers: []
      };
      items.push(item);
      open = { item, startAt: at };
      continue;
    }
    if (!open) continue;

    if (turn.speaker === open.item.askedBy) {
      // The asker talking again without asking a new question: close once an answer exists
      // (otherwise it's probably a continuation of the question itself).
      if (open.item.answers.length > 0) open = null;
      continue;
    }

    if (open.item.answers.length >= MAX_ANSWER_TURNS) {
      open = null;
      continue;
    }
    open.item.answers.push({
      turnId: turn.id,
      by: turn.speaker,
      text,
      translation: translation !== text ? translation : '',
      at
    });
  }
  return items;
}
