import { z } from 'zod';
import {
  PRIORITIES,
  SUGGESTION_KINDS,
  type ActionItem,
  type MeetingAnalysis,
  type NoteLanguage,
  type OutputLanguages,
  type Suggestion
} from '../../shared/types';
import { resolveOutputLanguages } from './prompt';

export const RawActionItemSchema = z.object({
  task: z.string().describe('Việc cần làm, ngắn gọn và bắt đầu bằng động từ.'),
  owner: z.string().describe('Người/vai trò phụ trách (ví dụ "Bạn", tên đối tác), hoặc "Chưa rõ"/"Unknown".'),
  deadline: z.string().describe('Hạn hoàn thành nếu được nêu trong hội thoại, nếu không ghi "Chưa rõ"/"Unknown".')
});

export const RawSuggestionSchema = z.object({
  kind: z.enum(SUGGESTION_KINDS).describe('Loại gợi ý hành động.'),
  priority: z.enum(PRIORITIES).describe('Mức độ cấp thiết ngay lúc này.'),
  title: z.string().describe('Tiêu đề ngắn gọn, tối đa 10 từ.'),
  detail: z.string().describe('1–2 câu giải thích vì sao và nên làm gì.'),
  sayThis: z.string().describe('Câu nói gợi ý (1–2 câu, theo đúng ngôn ngữ đầu ra), hoặc chuỗi rỗng nếu không cần.')
});

export const RawAnalysisSchema = z.object({
  summary: z.string().describe('Tóm tắt trạng thái cuộc họp đến hiện tại, 2–4 câu.'),
  keyPoints: z.array(z.string()).describe('Các thông tin cốt lõi đã trao đổi.'),
  decisions: z.array(z.string()).describe('Các quyết định/đồng thuận đã đạt được.'),
  actionItems: z.array(RawActionItemSchema).describe('Các việc cần làm đã được xác định.'),
  openQuestions: z.array(z.string()).describe('Các câu hỏi/vấn đề còn bỏ ngỏ.'),
  suggestions: z.array(RawSuggestionSchema).describe('2–5 gợi ý hành động cho người dùng, sắp xếp theo độ cấp thiết giảm dần.')
});

/** Bilingual output (noteLanguage = 'both'): primary fields are English, `*Vi` fields are Vietnamese. */
export const RawSuggestionBilingualSchema = RawSuggestionSchema.extend({
  titleVi: z.string().describe('Bản tiếng Việt của title.'),
  detailVi: z.string().describe('Bản tiếng Việt của detail.'),
  sayThisVi: z.string().describe('Bản tiếng Việt của sayThis; chuỗi rỗng nếu sayThis rỗng.')
});

export const RawAnalysisBilingualSchema = RawAnalysisSchema.extend({
  summaryVi: z.string().describe('Bản tiếng Việt của summary.'),
  keyPointsVi: z.array(z.string()).describe('Bản tiếng Việt của keyPoints, cùng độ dài và cùng thứ tự.'),
  decisionsVi: z.array(z.string()).describe('Bản tiếng Việt của decisions, cùng độ dài và cùng thứ tự.'),
  actionItemsVi: z.array(RawActionItemSchema).describe('Bản tiếng Việt của actionItems, cùng độ dài và cùng thứ tự.'),
  openQuestionsVi: z.array(z.string()).describe('Bản tiếng Việt của openQuestions, cùng độ dài và cùng thứ tự.'),
  suggestions: z.array(RawSuggestionBilingualSchema).describe('2–5 gợi ý hành động song ngữ, sắp xếp theo độ cấp thiết giảm dần.')
});

const NotesViFields = {
  summaryVi: z.string().describe('Bản tiếng Việt của summary.'),
  keyPointsVi: z.array(z.string()).describe('Bản tiếng Việt của keyPoints, cùng độ dài và cùng thứ tự.'),
  decisionsVi: z.array(z.string()).describe('Bản tiếng Việt của decisions, cùng độ dài và cùng thứ tự.'),
  actionItemsVi: z.array(RawActionItemSchema).describe('Bản tiếng Việt của actionItems, cùng độ dài và cùng thứ tự.'),
  openQuestionsVi: z.array(z.string()).describe('Bản tiếng Việt của openQuestions, cùng độ dài và cùng thứ tự.')
};

export type AnalysisSchemaOutput = NoteLanguage | boolean | Partial<OutputLanguages>;

/**
 * Builds the strict JSON schema for the selected per-section output languages.
 * `*Vi` fields are only present (and required) for sections configured as 'both', so strict
 * structured-output modes (OpenAI json_schema, Anthropic structured output) stay valid for any mix.
 */
export function buildAnalysisSchema(outputInput?: AnalysisSchemaOutput): typeof RawAnalysisSchema {
  const output = resolveOutputLanguages(outputInput);
  let suggestion: z.ZodObject<z.ZodRawShape> = RawSuggestionSchema;
  if (output.suggestions === 'both') {
    suggestion = suggestion.extend({
      titleVi: z.string().describe('Bản tiếng Việt của title.'),
      detailVi: z.string().describe('Bản tiếng Việt của detail.')
    });
  }
  if (output.sayThis === 'both') {
    suggestion = suggestion.extend({
      sayThisVi: z.string().describe('Bản tiếng Việt của sayThis; chuỗi rỗng nếu sayThis rỗng.')
    });
  }
  let schema: z.ZodObject<z.ZodRawShape> = RawAnalysisSchema.extend({ suggestions: z.array(suggestion) });
  if (output.notes === 'both') {
    schema = schema.extend(NotesViFields);
  }
  return schema as unknown as typeof RawAnalysisSchema;
}

export type RawSuggestion = z.infer<typeof RawSuggestionSchema>;
export type RawAnalysis = Omit<z.infer<typeof RawAnalysisSchema>, 'suggestions'> & {
  summaryVi?: string;
  keyPointsVi?: string[];
  decisionsVi?: string[];
  actionItemsVi?: z.infer<typeof RawActionItemSchema>[];
  openQuestionsVi?: string[];
  suggestions: (RawSuggestion & { titleVi?: string; detailVi?: string; sayThisVi?: string })[];
};

export interface PlainAnswer {
  text: string;
  model: string;
}

export interface ProviderAnalysisResult {
  analysis: MeetingAnalysis;
  usage: { inputTokens: number; outputTokens: number } | null;
  model: string;
}

/** The model or safety layer declined the request. */
export class AnalysisRefusalError extends Error {
  constructor(message = 'refusal') {
    super(message);
    this.name = 'AnalysisRefusalError';
  }
}

/** The provider returned a response that could not be parsed into the analysis schema. */
export class SchemaFailureError extends Error {
  constructor(message = 'schema') {
    super(message);
    this.name = 'SchemaFailureError';
  }
}

/** A user-facing error whose message is already friendly Vietnamese. */
export class AiUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiUserError';
  }
}

function optText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function optList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  return out.length > 0 ? out : undefined;
}

/** Converts the provider's raw JSON into the app's normalized analysis (ids, trimming, filtering). */
export function normalizeAnalysis(
  parsed: RawAnalysis,
  languageOrOutput: NoteLanguage | Partial<OutputLanguages> = 'vi'
): MeetingAnalysis {
  const output = resolveOutputLanguages(languageOrOutput);
  const stamp = Date.now().toString(36);
  const unknown = output.notes === 'vi' ? 'Chưa rõ' : 'Unknown';
  const unknownVi = 'Chưa rõ';
  const suggestions: Suggestion[] = parsed.suggestions.map((s, i) => {
    const item: Suggestion = {
      id: `sug-${stamp}-${i}`,
      kind: s.kind,
      priority: s.priority,
      title: s.title.trim(),
      detail: s.detail.trim(),
      sayThis: s.sayThis.trim()
    };
    const titleVi = optText(s.titleVi);
    const detailVi = optText(s.detailVi);
    const sayThisVi = optText(s.sayThisVi);
    if (titleVi) item.titleVi = titleVi;
    if (detailVi) item.detailVi = detailVi;
    if (sayThisVi) item.sayThisVi = sayThisVi;
    return item;
  });
  const actionItems: ActionItem[] = parsed.actionItems.map((a, i) => {
    const vi = Array.isArray(parsed.actionItemsVi) ? parsed.actionItemsVi[i] : undefined;
    const item: ActionItem = {
      task: a.task.trim(),
      owner: a.owner.trim() || unknown,
      deadline: a.deadline.trim() || unknown
    };
    if (vi) {
      const taskVi = optText(vi.task);
      const ownerVi = optText(vi.owner);
      const deadlineVi = optText(vi.deadline);
      if (taskVi) item.taskVi = taskVi;
      if (output.notes === 'both') {
        item.ownerVi = ownerVi ?? unknownVi;
        item.deadlineVi = deadlineVi ?? unknownVi;
      } else {
        if (ownerVi) item.ownerVi = ownerVi;
        if (deadlineVi) item.deadlineVi = deadlineVi;
      }
    }
    return item;
  });
  const analysis: MeetingAnalysis = {
    summary: parsed.summary.trim(),
    keyPoints: parsed.keyPoints.map((x) => x.trim()).filter(Boolean),
    decisions: parsed.decisions.map((x) => x.trim()).filter(Boolean),
    actionItems: actionItems.filter((a) => a.task),
    openQuestions: parsed.openQuestions.map((x) => x.trim()).filter(Boolean),
    suggestions: suggestions.filter((s) => s.title)
  };
  const summaryVi = optText(parsed.summaryVi);
  const keyPointsVi = optList(parsed.keyPointsVi);
  const decisionsVi = optList(parsed.decisionsVi);
  const openQuestionsVi = optList(parsed.openQuestionsVi);
  if (summaryVi) analysis.summaryVi = summaryVi;
  if (keyPointsVi) analysis.keyPointsVi = keyPointsVi;
  if (decisionsVi) analysis.decisionsVi = decisionsVi;
  if (openQuestionsVi) analysis.openQuestionsVi = openQuestionsVi;
  return analysis;
}

/**
 * Tolerant JSON extraction for providers that ignore response_format or wrap JSON in prose/fences.
 */
export function parseJsonFromText(input: string): unknown | null {
  if (typeof input !== 'string') return null;
  const text = input.replace(/^\uFEFF/, '').trim();
  if (!text) return null;

  const attempts: string[] = [text];

  const fenceRe = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(text)) !== null) {
    const inner = (match[1] ?? '').trim();
    if (inner) attempts.push(inner);
  }

  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) attempts.push(text.slice(first, last + 1));

  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

function isZodSchema(value: unknown): value is z.ZodTypeAny {
  return Boolean(value && typeof (value as { safeParse?: unknown }).safeParse === 'function');
}

export function parseAnalysisText(text: string, schemaOrOutput?: AnalysisSchemaOutput | z.ZodTypeAny): RawAnalysis {
  const value = parseJsonFromText(text);
  if (value === null) {
    throw new SchemaFailureError('Không tìm thấy JSON hợp lệ trong phản hồi.');
  }
  const schema: z.ZodTypeAny = isZodSchema(schemaOrOutput)
    ? schemaOrOutput
    : schemaOrOutput === undefined || schemaOrOutput === false
      ? RawAnalysisSchema
      : schemaOrOutput === true
        ? RawAnalysisBilingualSchema
        : buildAnalysisSchema(schemaOrOutput);
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path?.length ? issue.path.join('.') : '(root)';
    throw new SchemaFailureError(`JSON thiếu hoặc sai trường "${path}": ${issue?.message ?? 'không hợp lệ'}`);
  }
  return result.data as RawAnalysis;
}
