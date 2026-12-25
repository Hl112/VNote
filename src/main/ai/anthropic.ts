import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { isHttpUrl, isLocalEndpoint, normalizeAnthropicBaseUrl } from '../../shared/aiProvider';
import type { AnthropicAuthMode, AnthropicJsonMode } from '../../shared/types';
import { promptOutputLanguages, withOutputFormatInstruction, type AnalysisPrompt, type PlainPrompt } from './prompt';
import {
  AiUserError,
  AnalysisRefusalError,
  SchemaFailureError,
  buildAnalysisSchema,
  normalizeAnalysis,
  parseAnalysisText,
  type PlainAnswer,
  type ProviderAnalysisResult,
  type RawAnalysis
} from './schema';

export interface AnthropicRuntimeConfig {
  baseUrl: string;
  model: string;
  jsonMode: AnthropicJsonMode;
  authMode: AnthropicAuthMode;
  /** True only when the configured base URL is the official Anthropic API. */
  official: boolean;
  /**
   * Stored API key. For the official endpoint, null means "let the SDK resolve env credentials";
   * for custom endpoints, null means "no key configured" (placeholder is sent).
   */
  apiKey: string | null;
}

const NATIVE_MAX_TOKENS = 16000;
const FALLBACK_MAX_TOKENS = 4096;
const TEST_MAX_TOKENS = 64;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

function createClient(cfg: AnthropicRuntimeConfig, maxRetries: number): Anthropic {
  const common = { timeout: 60_000, maxRetries };
  if (cfg.official) {
    // No explicit baseURL: the SDK keeps its default official endpoint (and still honors
    // ANTHROPIC_BASE_URL if the user/proxy/test environment sets it).
    return cfg.apiKey ? new Anthropic({ apiKey: cfg.apiKey, ...common }) : new Anthropic(common);
  }
  const baseURL = normalizeAnthropicBaseUrl(cfg.baseUrl);
  const key = cfg.apiKey?.trim() || 'not-needed';
  if (cfg.authMode === 'bearer') {
    // authToken sends `Authorization: Bearer <key>`.
    return new Anthropic({ authToken: key, baseURL, ...common });
  }
  // SDK 1.25 sends `Authorization: Bearer` for `apiKey` too; classic Anthropic-compatible
  // gateways expect `x-api-key`, so set it explicitly and clear the Authorization header.
  const defaultHeaders = { 'x-api-key': key, Authorization: null } as unknown as Record<string, string>;
  return new Anthropic({ apiKey: key, baseURL, defaultHeaders, ...common });
}

function statusOf(err: unknown): number | undefined {
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') return err.status;
  return undefined;
}

function clip(text: string, max = 320): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(normalizeAnthropicBaseUrl(baseUrl)).host;
  } catch {
    return baseUrl;
  }
}

function extractText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const b = block as { type?: unknown; text?: unknown };
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join('');
}

function usageOf(usage: { input_tokens?: number; output_tokens?: number } | null | undefined): ProviderAnalysisResult['usage'] {
  if (!usage) return null;
  return {
    inputTokens: Number(usage.input_tokens ?? 0),
    outputTokens: Number(usage.output_tokens ?? 0)
  };
}

function isFormatFallbackStatus(status: number | undefined, cfg: AnthropicRuntimeConfig): boolean {
  if (status === 400 || status === 422) return true;
  // Custom gateways sometimes answer 404 for unknown request fields such as output_config.
  return !cfg.official && status === 404;
}

function isUnsupportedModelsEndpoint(err: unknown): boolean {
  const status = statusOf(err);
  return status === 400 || status === 404 || status === 405 || status === 422 || status === 501;
}

/** Native Claude path (official endpoint only): structured outputs, effort and server-side fallback. */
async function analyzeNative(prompt: AnalysisPrompt, mode: 'live' | 'final', cfg: AnthropicRuntimeConfig): Promise<ProviderAnalysisResult> {
  const client = createClient(cfg, 2);
  const output = promptOutputLanguages(prompt);
  const schema = buildAnalysisSchema(output);
  const effort = mode === 'final' ? 'medium' : 'low';
  let lastFailure: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await client.beta.messages.parse({
        model: cfg.model,
        max_tokens: NATIVE_MAX_TOKENS,
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
        output_config: {
          effort,
          format: zodOutputFormat(schema)
        }
      });

      if (response.stop_reason === 'refusal') {
        throw new AnalysisRefusalError('refusal');
      }
      if (response.stop_reason === 'schema_enforcement_failed' || !response.parsed_output) {
        lastFailure = new SchemaFailureError('schema_enforcement_failed');
        continue;
      }

      const parsed = schema.parse(response.parsed_output) as RawAnalysis;
      return {
        analysis: normalizeAnalysis(parsed, output),
        usage: usageOf(response.usage),
        model: response.model || cfg.model
      };
    } catch (err) {
      if (err instanceof Anthropic.APIError || err instanceof AnalysisRefusalError) throw err;
      lastFailure = err instanceof SchemaFailureError ? err : new SchemaFailureError(err instanceof Error ? err.message : 'parse');
    }
  }
  throw lastFailure ?? new SchemaFailureError('unknown');
}

/**
 * Conservative compatibility ladder for Anthropic-compatible endpoints (and as a fallback for the
 * official endpoint): plain `messages.create`, optional GA structured output, then prompt-only JSON.
 */
async function analyzeCompat(prompt: AnalysisPrompt, cfg: AnthropicRuntimeConfig): Promise<ProviderAnalysisResult> {
  const client = createClient(cfg, cfg.official ? 2 : 1);
  const output = promptOutputLanguages(prompt);
  const schema = buildAnalysisSchema(output);
  const tiers: Array<'structured' | 'plain'> =
    cfg.jsonMode === 'auto' ? ['structured', 'plain'] : cfg.jsonMode === 'json_schema' ? ['structured'] : ['plain'];
  const allowFallback = cfg.jsonMode === 'auto';
  let lastFailure: Error | null = null;

  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    const hasNextTier = i < tiers.length - 1;
    const userContent = tier === 'structured' ? prompt.user : withOutputFormatInstruction(prompt.user, output);
    let maxTokens = NATIVE_MAX_TOKENS;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const params: Anthropic.MessageCreateParamsNonStreaming = {
          model: cfg.model,
          max_tokens: maxTokens,
          system: prompt.system,
          messages: [{ role: 'user', content: userContent }]
        };
        if (tier === 'structured') {
          params.output_config = { format: zodOutputFormat(schema) } as Anthropic.MessageCreateParamsNonStreaming['output_config'];
        }

        const response = await client.messages.create(params);
        if (response.stop_reason === 'refusal') {
          throw new AnalysisRefusalError('refusal');
        }
        const text = extractText(response.content);
        if (!text.trim()) {
          lastFailure = new SchemaFailureError('Phản hồi rỗng.');
          break;
        }

        let parsed;
        try {
          parsed = parseAnalysisText(text, schema);
        } catch (err) {
          lastFailure =
            response.stop_reason === 'max_tokens'
              ? new SchemaFailureError('Phản hồi bị cắt do giới hạn max_tokens.')
              : err instanceof Error
                ? err
                : new SchemaFailureError('parse');
          break;
        }

        return {
          analysis: normalizeAnalysis(parsed, output),
          usage: usageOf(response.usage),
          model: response.model || cfg.model
        };
      } catch (err) {
        if (err instanceof AnalysisRefusalError) throw err;
        if (err instanceof Anthropic.APIError) {
          const status = statusOf(err);
          const message = err.message || '';
          // Some smaller models/gateways cap max_tokens below 16k: retry once with a safer limit.
          if (attempt === 0 && (status === 400 || status === 422) && /max[_ ]?tokens/i.test(message) && maxTokens !== FALLBACK_MAX_TOKENS) {
            maxTokens = FALLBACK_MAX_TOKENS;
            continue;
          }
          if (hasNextTier && allowFallback && tier === 'structured' && isFormatFallbackStatus(status, cfg)) {
            lastFailure = err;
            break;
          }
          throw err;
        }
        throw err;
      }
    }
  }
  throw lastFailure ?? new SchemaFailureError('unknown');
}

export function mapAnthropicError(
  err: unknown,
  cfg?: Pick<AnthropicRuntimeConfig, 'official' | 'model' | 'baseUrl'>
): string {
  const official = Boolean(cfg?.official);
  const who = official ? 'Claude' : 'Anthropic-compatible';

  if (err instanceof AiUserError) return err.message;
  if (err instanceof AnalysisRefusalError) {
    return official
      ? 'Claude từ chối phân tích nội dung này. Hãy thử lại hoặc kiểm tra nội dung cuộc họp.'
      : 'Nhà cung cấp AI đã từ chối phân tích nội dung này. Hãy thử lại hoặc kiểm tra nội dung cuộc họp.';
  }
  if (err instanceof SchemaFailureError) {
    return official
      ? 'Claude trả về dữ liệu không đúng định dạng sau hai lần thử. Vui lòng thử lại.'
      : 'AI trả về dữ liệu không đúng định dạng JSON. Hãy thử lại; nếu vẫn lỗi, chọn Định dạng JSON = Tự động trong Cài đặt.';
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return official
      ? 'Khóa Claude API không hợp lệ hoặc đã hết hạn. Kiểm tra lại trong Cài đặt.'
      : 'Khóa API không hợp lệ hoặc endpoint yêu cầu xác thực (HTTP 401). Kiểm tra lại khóa và kiểu xác thực trong Cài đặt.';
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return 'Khóa API không có quyền gọi endpoint/model này (HTTP 403).';
  }
  if (err instanceof Anthropic.NotFoundError) {
    return official
      ? `Không tìm thấy model “${cfg?.model ?? ''}” trên Anthropic. Kiểm tra lại tên model.`
      : `Không tìm thấy endpoint hoặc model “${cfg?.model ?? ''}” (HTTP 404). Kiểm tra Base URL (không gồm /v1) và tên model.`;
  }
  if (err instanceof Anthropic.RateLimitError) {
    return `${who} đang giới hạn tần suất. Sẽ thử lại ở lần cập nhật sau.`;
  }
  if (err instanceof Anthropic.BadRequestError) {
    const detail = clip(err.message);
    return official
      ? `Yêu cầu tới Claude API không hợp lệ: ${detail}`
      : `Endpoint không chấp nhận yêu cầu (HTTP 400): ${detail}. Nếu endpoint không hỗ trợ structured output, hãy chọn Định dạng JSON = Tự động trong Cài đặt.`;
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return 'Endpoint AI phản hồi quá lâu. Kiểm tra mạng/endpoint và thử lại.';
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return `Không kết nối được tới endpoint AI${official ? '' : ` (${hostOf(cfg?.baseUrl ?? '')})`}. Kiểm tra Base URL, mạng hoặc dịch vụ local đã chạy chưa.`;
  }
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === 'number' ? err.status : undefined;
    if (status === 400 || status === 422) {
      return `Endpoint không chấp nhận yêu cầu (HTTP ${status}): ${clip(err.message)}. Nếu endpoint không hỗ trợ structured output, hãy chọn Định dạng JSON = Tự động trong Cài đặt.`;
    }
    return `${who} báo lỗi${status ? ` (${status})` : ''}: ${clip(err.message)}`;
  }
  if (err instanceof Error) {
    if (/api[_ ]?key|auth/i.test(err.message) && /missing|not set|environment/i.test(err.message)) {
      return official ? 'Chưa cấu hình khóa Claude API. Mở Cài đặt để nhập khóa.' : 'Chưa cấu hình khóa API cho Anthropic-compatible. Mở Cài đặt để nhập khóa.';
    }
    return err.message;
  }
  return 'Lỗi không xác định khi gọi nhà cung cấp AI.';
}

const ASK_MAX_TOKENS = 1200;

/** Free-form message (no structured output) for selection translation / questions. */
export async function askWithAnthropic(prompt: PlainPrompt, cfg: AnthropicRuntimeConfig): Promise<PlainAnswer> {
  try {
    const client = createClient(cfg, 1);
    let maxTokens = ASK_MAX_TOKENS;
    const create = (limit: number) =>
      client.messages.create({
        model: cfg.model,
        max_tokens: limit,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }]
      });
    let response: Anthropic.Message;
    try {
      response = await create(maxTokens);
    } catch (err) {
      // Some smaller gateways cap max_tokens: retry once with a safer limit.
      if (err instanceof Anthropic.APIError && (err.status === 400 || err.status === 422) && /max[_ ]?tokens/i.test(err.message || '') && maxTokens !== FALLBACK_MAX_TOKENS) {
        maxTokens = FALLBACK_MAX_TOKENS;
        response = await create(maxTokens);
      } else {
        throw err;
      }
    }
    if (response.stop_reason === 'refusal') {
      throw new AiUserError('AI đã từ chối trả lời nội dung này. Hãy thử lại hoặc chọn đoạn khác.');
    }
    const text = extractText(response.content).trim();
    if (!text) throw new AiUserError('AI trả về nội dung rỗng. Hãy thử lại hoặc đổi model.');
    return { text, model: response.model || cfg.model };
  } catch (err) {
    if (err instanceof AiUserError) throw err;
    throw new AiUserError(mapAnthropicError(err, cfg));
  }
}

export async function analyzeWithAnthropic(
  prompt: AnalysisPrompt,
  mode: 'live' | 'final',
  cfg: AnthropicRuntimeConfig
): Promise<ProviderAnalysisResult> {
  try {
    if (cfg.official) {
      if (cfg.jsonMode === 'none') {
        return await analyzeCompat(prompt, cfg);
      }
      try {
        return await analyzeNative(prompt, mode, cfg);
      } catch (err) {
        // In auto mode, a 400/422 on native-only parameters falls back to the conservative ladder.
        if (cfg.jsonMode === 'auto' && err instanceof Anthropic.APIError && (err.status === 400 || err.status === 422)) {
          return await analyzeCompat(prompt, cfg);
        }
        throw err;
      }
    }
    return await analyzeCompat(prompt, cfg);
  } catch (err) {
    throw err instanceof AiUserError ? err : new AiUserError(mapAnthropicError(err, cfg));
  }
}

async function collectModelIds(client: Anthropic): Promise<string[]> {
  const ids: string[] = [];
  for await (const model of client.models.list()) {
    if (typeof model?.id === 'string') ids.push(model.id);
    if (ids.length >= 300) break;
  }
  return ids;
}

/** Resolves a model id from `models.list<ModelInfo>`'s first page, then minimal message fallback. */
async function verifyCustomEndpoint(client: Anthropic, cfg: AnthropicRuntimeConfig): Promise<{ ok: boolean; message: string }> {
  let listed: string[] | null = null;
  try {
    listed = await collectModelIds(client);
  } catch (err) {
    if (!isUnsupportedModelsEndpoint(err)) throw err;
  }
  if (listed && (listed.length === 0 || listed.includes(cfg.model))) {
    // Keyless remote gateways may expose a public /models list; verify chat access with a tiny call.
    if (cfg.apiKey?.trim() || isLocalEndpoint(cfg.baseUrl)) {
      return { ok: true, message: `Kết nối Anthropic-compatible thành công (${hostOf(cfg.baseUrl)}).` };
    }
  }
  // Endpoint has no usable /models list (or doesn't list this model): send a tiny message instead.
  const res = await client.messages.create({
    model: cfg.model,
    max_tokens: TEST_MAX_TOKENS,
    messages: [{ role: 'user', content: 'Reply with OK.' }]
  });
  return { ok: true, message: `Kết nối thành công tới ${hostOf(cfg.baseUrl)} · model ${res.model || cfg.model}.` };
}

export async function testAnthropicCompatible(cfg: AnthropicRuntimeConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const base = normalizeAnthropicBaseUrl(cfg.baseUrl);
    if (!isHttpUrl(base)) {
      return { ok: false, message: 'Base URL không hợp lệ. Nhập URL http(s), ví dụ https://api.anthropic.com.' };
    }
    if (!cfg.model.trim()) {
      return { ok: false, message: 'Chưa nhập tên model.' };
    }
    const client = createClient(cfg, 1);
    if (cfg.official) {
      const model = await client.models.retrieve(cfg.model);
      return { ok: true, message: `Kết nối Claude thành công (${model.display_name || cfg.model}).` };
    }
    return await verifyCustomEndpoint(client, cfg);
  } catch (err) {
    return { ok: false, message: mapAnthropicError(err, cfg) };
  }
}

export async function listAnthropicModels(cfg: AnthropicRuntimeConfig): Promise<string[]> {
  try {
    const base = normalizeAnthropicBaseUrl(cfg.baseUrl);
    if (!isHttpUrl(base)) {
      throw new AiUserError('Base URL không hợp lệ. Nhập URL http(s), ví dụ https://api.anthropic.com.');
    }
    const client = createClient(cfg, 1);
    const ids = await collectModelIds(client);
    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  } catch (err) {
    if (err instanceof AiUserError) throw err;
    if (isUnsupportedModelsEndpoint(err)) {
      throw new AiUserError('Endpoint không hỗ trợ liệt kê model. Hãy nhập tên model thủ công.');
    }
    throw new AiUserError(mapAnthropicError(err, cfg));
  }
}
