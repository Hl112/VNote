import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import { isHttpUrl, isLocalEndpoint, normalizeOpenAiBaseUrl } from '../../shared/aiProvider';
import type { OpenAiJsonMode } from '../../shared/types';
import { promptOutputLanguages, withOutputFormatInstruction, type AnalysisPrompt, type PlainPrompt } from './prompt';
import {
  AiUserError,
  AnalysisRefusalError,
  SchemaFailureError,
  buildAnalysisSchema,
  normalizeAnalysis,
  parseAnalysisText,
  type PlainAnswer,
  type ProviderAnalysisResult
} from './schema';

export interface OpenAiRuntimeConfig {
  baseUrl: string;
  model: string;
  jsonMode: OpenAiJsonMode;
  /** May be null/empty for local or proxied endpoints that do not require authentication. */
  apiKey: string | null;
}

type FormatTier = 'json_schema' | 'json_object' | 'none';

const RESPONSE_FORMAT_NAME = 'meeting_analysis';
const TEST_CHAT_PROMPT = 'Reply with OK.';

function createClient(cfg: OpenAiRuntimeConfig, maxRetries: number): OpenAI {
  return new OpenAI({
    apiKey: cfg.apiKey?.trim() || 'not-needed',
    baseURL: normalizeOpenAiBaseUrl(cfg.baseUrl),
    timeout: 60_000,
    maxRetries
  });
}

function statusOf(err: unknown): number | undefined {
  if (err instanceof OpenAI.APIError && typeof err.status === 'number') return err.status;
  return undefined;
}

function clip(text: string, max = 320): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(normalizeOpenAiBaseUrl(baseUrl)).host;
  } catch {
    return baseUrl;
  }
}

function isUnsupportedModelsEndpoint(err: unknown): boolean {
  const status = statusOf(err);
  return status === 400 || status === 404 || status === 405 || status === 422 || status === 501;
}

function extractContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') {
      parts.push(part);
      continue;
    }
    if (part && typeof part === 'object') {
      const text = (part as { text?: unknown }).text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  return parts.join('');
}

function usageOf(usage: unknown): ProviderAnalysisResult['usage'] {
  if (!usage || typeof usage !== 'object') return null;
  const u = usage as { prompt_tokens?: unknown; completion_tokens?: unknown };
  if (typeof u.prompt_tokens !== 'number' && typeof u.completion_tokens !== 'number') return null;
  return {
    inputTokens: typeof u.prompt_tokens === 'number' ? u.prompt_tokens : 0,
    outputTokens: typeof u.completion_tokens === 'number' ? u.completion_tokens : 0
  };
}

function responseFormatFor(
  tier: FormatTier,
  schema: ReturnType<typeof buildAnalysisSchema>
): OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming['response_format'] | undefined {
  if (tier === 'json_schema') {
    return zodResponseFormat(schema, RESPONSE_FORMAT_NAME) as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming['response_format'];
  }
  if (tier === 'json_object') return { type: 'json_object' };
  return undefined;
}

function tiersFor(jsonMode: OpenAiJsonMode): FormatTier[] {
  if (jsonMode === 'auto') return ['json_schema', 'json_object', 'none'];
  return [jsonMode];
}

export function mapOpenAiError(err: unknown, cfg?: Pick<OpenAiRuntimeConfig, 'model' | 'baseUrl'>): string {
  if (err instanceof AiUserError) return err.message;
  if (err instanceof AnalysisRefusalError) {
    return 'Nhà cung cấp AI đã từ chối phân tích nội dung này. Hãy thử lại hoặc kiểm tra nội dung cuộc họp.';
  }
  if (err instanceof SchemaFailureError) {
    return 'AI trả về dữ liệu không đúng định dạng JSON. Hãy thử lại; nếu vẫn lỗi, chọn Định dạng JSON = Tự động trong Cài đặt.';
  }
  if (err instanceof OpenAI.AuthenticationError) {
    return 'Khóa API không hợp lệ hoặc endpoint yêu cầu xác thực (HTTP 401). Kiểm tra lại khóa OpenAI-compatible trong Cài đặt.';
  }
  if (err instanceof OpenAI.PermissionDeniedError) {
    return 'Khóa API không có quyền gọi endpoint/model này (HTTP 403).';
  }
  if (err instanceof OpenAI.NotFoundError) {
    const model = cfg?.model?.trim();
    return model
      ? `Không tìm thấy endpoint hoặc model “${model}” (HTTP 404). Kiểm tra Base URL (thường kết thúc bằng /v1) và tên model.`
      : 'Không tìm thấy endpoint (HTTP 404). Kiểm tra Base URL (thường kết thúc bằng /v1).';
  }
  if (err instanceof OpenAI.RateLimitError) {
    return 'Nhà cung cấp AI đang giới hạn tần suất (HTTP 429). Sẽ thử lại ở lần cập nhật sau.';
  }
  if (err instanceof OpenAI.APIConnectionTimeoutError) {
    return 'Endpoint AI phản hồi quá lâu. Kiểm tra mạng/endpoint và thử lại.';
  }
  if (err instanceof OpenAI.APIConnectionError) {
    return `Không kết nối được tới endpoint AI (${hostOf(cfg?.baseUrl ?? '')}). Kiểm tra Base URL, mạng hoặc dịch vụ local đã chạy chưa.`;
  }
  if (err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError) {
    const status = statusOf(err) ?? 400;
    return `Endpoint không chấp nhận yêu cầu (HTTP ${status}): ${clip(err.message)}. Nếu endpoint không hỗ trợ JSON Schema/JSON Object, hãy chọn Định dạng JSON = Tự động trong Cài đặt.`;
  }
  if (err instanceof OpenAI.APIError) {
    const status = typeof err.status === 'number' ? err.status : undefined;
    return `Endpoint AI báo lỗi${status ? ` (${status})` : ''}: ${clip(err.message)}`;
  }
  if (err instanceof Error) return err.message;
  return 'Lỗi không xác định khi gọi nhà cung cấp AI.';
}

export async function analyzeWithOpenAiCompatible(
  prompt: AnalysisPrompt,
  mode: 'live' | 'final',
  cfg: OpenAiRuntimeConfig
): Promise<ProviderAnalysisResult> {
  try {
    const client = createClient(cfg, 1);
    const tiers = tiersFor(cfg.jsonMode);
    const allowFallback = cfg.jsonMode === 'auto';
    let lastFailure: Error | null = null;

    const output = promptOutputLanguages(prompt);
    const schema = buildAnalysisSchema(output);
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      const hasNextTier = i < tiers.length - 1;
      const userContent = tier === 'json_schema' ? prompt.user : withOutputFormatInstruction(prompt.user, output);
      const responseFormat = responseFormatFor(tier, schema);
      const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
        model: cfg.model,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: userContent }
        ]
      };
      if (responseFormat) params.response_format = responseFormat;

      try {
        const completion = await client.chat.completions.create(params);
        const choice = completion.choices?.[0];
        const message = choice?.message as { content?: unknown; refusal?: unknown } | undefined;

        const refusal = message?.refusal;
        if (typeof refusal === 'string' && refusal.trim()) {
          throw new AnalysisRefusalError('refusal');
        }

        const text = extractContent(message?.content);
        if (!text.trim()) {
          throw new SchemaFailureError('Phản hồi rỗng.');
        }

        let parsed;
        try {
          parsed = parseAnalysisText(text, schema);
        } catch (err) {
          if (choice?.finish_reason === 'length') {
            throw new SchemaFailureError('Phản hồi bị cắt do giới hạn độ dài (finish_reason = length).');
          }
          throw err;
        }

        return {
          analysis: normalizeAnalysis(parsed, output),
          usage: usageOf(completion.usage),
          model: completion.model || cfg.model
        };
      } catch (err) {
        if (err instanceof AnalysisRefusalError) throw err;
        if (err instanceof SchemaFailureError) {
          lastFailure = err;
          if (allowFallback && hasNextTier) continue;
          throw err;
        }
        if (err instanceof OpenAI.APIError) {
          const status = statusOf(err);
          // 400/422 usually mean the endpoint rejects response_format (or another parameter):
          // in auto mode, step down to the next, less demanding format tier.
          if (allowFallback && hasNextTier && (status === 400 || status === 422)) {
            lastFailure = err;
            continue;
          }
          throw err;
        }
        throw err;
      }
    }

    throw lastFailure ?? new SchemaFailureError('unknown');
  } catch (err) {
    throw err instanceof AiUserError ? err : new AiUserError(mapOpenAiError(err, cfg));
  }
}

/** Free-form chat completion (no JSON schema) for selection translation / questions. */
export async function askWithOpenAiCompatible(prompt: PlainPrompt, cfg: OpenAiRuntimeConfig): Promise<PlainAnswer> {
  try {
    const client = createClient(cfg, 1);
    const completion = await client.chat.completions.create({
      model: cfg.model,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user }
      ]
    });
    const message = completion.choices?.[0]?.message as { content?: unknown; refusal?: unknown } | undefined;
    if (typeof message?.refusal === 'string' && message.refusal.trim()) {
      throw new AiUserError('Nhà cung cấp AI đã từ chối trả lời nội dung này. Hãy thử lại hoặc chọn đoạn khác.');
    }
    const text = extractContent(message?.content).trim();
    if (!text) throw new AiUserError('AI trả về nội dung rỗng. Hãy thử lại hoặc đổi model.');
    return { text, model: completion.model || cfg.model };
  } catch (err) {
    if (err instanceof AiUserError) throw err;
    throw new AiUserError(mapOpenAiError(err, cfg));
  }
}

async function collectModelIds(client: OpenAI): Promise<string[]> {
  const ids: string[] = [];
  for await (const model of client.models.list()) {
    const id = (model as { id?: unknown })?.id;
    if (typeof id === 'string' && id) ids.push(id);
    if (ids.length >= 500) break;
  }
  return ids;
}

export async function testOpenAiCompatible(cfg: OpenAiRuntimeConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const base = normalizeOpenAiBaseUrl(cfg.baseUrl);
    if (!isHttpUrl(base)) {
      return { ok: false, message: 'Base URL không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.' };
    }
    if (!cfg.model.trim()) {
      return { ok: false, message: 'Chưa nhập tên model.' };
    }

    const client = createClient(cfg, 1);
    let listed: string[] | null = null;
    try {
      listed = await collectModelIds(client);
    } catch (err) {
      if (err instanceof OpenAI.APIError && !isUnsupportedModelsEndpoint(err)) {
        return { ok: false, message: mapOpenAiError(err, cfg) };
      }
      // Unsupported /models endpoint or non-standard payload: verify with a tiny chat completion instead.
      listed = null;
    }

    if (listed && (listed.length === 0 || listed.includes(cfg.model))) {
      // A public /models list (e.g. OpenRouter) does not prove that chat works without a key,
      // so keyless remote endpoints still go through the tiny chat completion check below.
      if (cfg.apiKey?.trim() || isLocalEndpoint(cfg.baseUrl)) {
        return { ok: true, message: `Kết nối OpenAI-compatible thành công (${hostOf(cfg.baseUrl)}).` };
      }
    }

    const completion = await client.chat.completions.create({
      model: cfg.model,
      messages: [{ role: 'user', content: TEST_CHAT_PROMPT }]
    });
    return {
      ok: true,
      message: `Kết nối thành công tới ${hostOf(cfg.baseUrl)} · model ${completion.model || cfg.model}.`
    };
  } catch (err) {
    return { ok: false, message: mapOpenAiError(err, cfg) };
  }
}

export async function listOpenAiCompatibleModels(cfg: OpenAiRuntimeConfig): Promise<string[]> {
  try {
    const base = normalizeOpenAiBaseUrl(cfg.baseUrl);
    if (!isHttpUrl(base)) {
      throw new AiUserError('Base URL không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.');
    }
    const client = createClient(cfg, 1);
    const ids = await collectModelIds(client);
    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  } catch (err) {
    if (err instanceof AiUserError) throw err;
    if (isUnsupportedModelsEndpoint(err)) {
      throw new AiUserError('Endpoint không hỗ trợ liệt kê model. Hãy nhập tên model thủ công.');
    }
    throw new AiUserError(mapOpenAiError(err, cfg));
  }
}
