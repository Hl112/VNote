import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import {
  isHttpUrl,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '../../shared/aiProvider';
import { isOfficialOpenAiBaseUrl } from '../../shared/realtimeConfig';
import type {
  AppPreferences,
  TranslatorModelsRequest,
  TranslatorPromptProfile,
  TranslatorProtocol,
  TranslatorSource
} from '../../shared/types';
import { listAnthropicModels } from '../ai/anthropic';
import { listOpenAiCompatibleModels } from '../ai/openaiCompatible';
import { AiUserError } from '../ai/schema';
import { getTranslatorCloudKey, loadPrefs } from '../settings';
import { buildTranslatorMessages } from './translatorPrompt';
import { sanitizeTranslationOutput } from './translatorOutput';

export interface TranslatorRuntimeConfig {
  source: TranslatorSource;
  protocol: TranslatorProtocol;
  baseUrl: string;
  model: string;
  apiKey: string | null;
  promptProfile: TranslatorPromptProfile;
  local: boolean;
  official: boolean;
}

export interface TranslatorClient {
  readonly label: string;
  translate(text: string, source: string, target: string): Promise<string>;
  test(): Promise<{ ok: boolean; message: string }>;
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

function clip(text: string, max = 240): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function resolveTranslatorConfig(prefs: AppPreferences = loadPrefs()): TranslatorRuntimeConfig {
  if (prefs.translatorSource === 'local') {
    return {
      source: 'local',
      protocol: 'openai',
      baseUrl: normalizeOpenAiBaseUrl(prefs.translatorLocalBaseUrl),
      model: prefs.translatorLocalModel.trim(),
      apiKey: null,
      promptProfile: prefs.translatorPrompt,
      local: true,
      official: false
    };
  }
  const key = getTranslatorCloudKey(prefs);
  if (prefs.translatorCloudProtocol === 'anthropic') {
    const baseUrl = normalizeAnthropicBaseUrl(prefs.translatorCloudBaseUrl);
    return {
      source: 'cloud',
      protocol: 'anthropic',
      baseUrl,
      model: prefs.translatorCloudModel.trim(),
      apiKey: key,
      promptProfile: prefs.translatorPrompt,
      local: false,
      official: isOfficialAnthropicBaseUrl(baseUrl)
    };
  }
  return {
    source: 'cloud',
    protocol: 'openai',
    baseUrl: normalizeOpenAiBaseUrl(prefs.translatorCloudBaseUrl),
    model: prefs.translatorCloudModel.trim(),
    apiKey: key,
    promptProfile: prefs.translatorPrompt,
    local: false,
    official: isOfficialOpenAiBaseUrl(prefs.translatorCloudBaseUrl)
  };
}

export interface TranslatorFormInput {
  source?: TranslatorSource;
  promptProfile?: TranslatorPromptProfile;
  localBaseUrl?: string;
  localModel?: string;
  cloudProtocol?: TranslatorProtocol;
  cloudBaseUrl?: string;
  cloudModel?: string;
  cloudApiKey?: string;
}

/** Builds a runtime config from unsaved Settings form values, falling back to saved prefs. */
export function buildTranslatorConfig(input: TranslatorFormInput, prefs: AppPreferences = loadPrefs()): TranslatorRuntimeConfig {
  const source = input.source ?? prefs.translatorSource;
  const promptProfile = input.promptProfile ?? prefs.translatorPrompt;
  if (source === 'local') {
    return {
      source: 'local',
      protocol: 'openai',
      baseUrl: normalizeOpenAiBaseUrl(input.localBaseUrl ?? prefs.translatorLocalBaseUrl),
      model: (input.localModel ?? prefs.translatorLocalModel).trim(),
      apiKey: null,
      promptProfile,
      local: true,
      official: false
    };
  }
  const protocol = input.cloudProtocol ?? prefs.translatorCloudProtocol;
  const apiKey = input.cloudApiKey?.trim() || getTranslatorCloudKey(prefs);
  if (protocol === 'anthropic') {
    const baseUrl = normalizeAnthropicBaseUrl(input.cloudBaseUrl ?? prefs.translatorCloudBaseUrl);
    return {
      source: 'cloud',
      protocol: 'anthropic',
      baseUrl,
      model: (input.cloudModel ?? prefs.translatorCloudModel).trim(),
      apiKey,
      promptProfile,
      local: false,
      official: isOfficialAnthropicBaseUrl(baseUrl)
    };
  }
  const baseUrl = normalizeOpenAiBaseUrl(input.cloudBaseUrl ?? prefs.translatorCloudBaseUrl);
  return {
    source: 'cloud',
    protocol: 'openai',
    baseUrl,
    model: (input.cloudModel ?? prefs.translatorCloudModel).trim(),
    apiKey,
    promptProfile,
    local: false,
    official: isOfficialOpenAiBaseUrl(baseUrl)
  };
}

export function validateTranslatorConfig(cfg: TranslatorRuntimeConfig): string | null {
  if (!isHttpUrl(cfg.baseUrl)) {
    return cfg.protocol === 'anthropic'
      ? 'Base URL của bộ dịch Anthropic-compatible không hợp lệ (không gồm /v1).'
      : 'Base URL của bộ dịch không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.';
  }
  if (!cfg.model) return 'Chưa nhập tên model cho bộ dịch.';
  if (!cfg.local && cfg.official && !cfg.apiKey?.trim()) {
    return cfg.protocol === 'anthropic'
      ? 'Bộ dịch Claude chính thức cần khóa API. Nhập khóa hoặc chuyển sang endpoint tùy chỉnh.'
      : 'Bộ dịch OpenAI chính thức cần khóa API. Nhập khóa hoặc chuyển sang endpoint tùy chỉnh.';
  }
  return null;
}

function extractOpenAiContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === 'string') parts.push(part);
    else if (part && typeof part === 'object') {
      const text = (part as { text?: unknown }).text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  return parts.join('');
}

function extractAnthropicText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const b = block as { type?: unknown; text?: unknown };
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.join('');
}

export function mapTranslatorError(err: unknown, cfg?: Pick<TranslatorRuntimeConfig, 'protocol' | 'model' | 'baseUrl' | 'local' | 'official'>): string {
  if (err instanceof AiUserError) return err.message;
  const where = cfg ? hostOf(cfg.baseUrl) : '';
  const model = cfg?.model || '';

  if (cfg?.protocol === 'anthropic' && err instanceof Anthropic.APIError) {
    if (err instanceof Anthropic.AuthenticationError) {
      return 'Khóa API của bộ dịch không hợp lệ hoặc đã hết hạn (HTTP 401).';
    }
    if (err instanceof Anthropic.PermissionDeniedError) return 'Khóa API của bộ dịch không có quyền gọi model này (HTTP 403).';
    if (err instanceof Anthropic.NotFoundError) {
      return `Không tìm thấy model “${model}” hoặc endpoint của bộ dịch (HTTP 404). Kiểm tra Base URL và tên model.`;
    }
    if (err instanceof Anthropic.RateLimitError) return 'Bộ dịch đang bị giới hạn tần suất (HTTP 429). Thử lại sau ít giây.';
    if (err instanceof Anthropic.APIConnectionTimeoutError) return 'Bộ dịch phản hồi quá lâu. Kiểm tra endpoint/mạng và thử lại.';
    if (err instanceof Anthropic.APIConnectionError) return `Không kết nối được tới bộ dịch (${where}). Kiểm tra Base URL/mạng.`;
    const status = typeof err.status === 'number' ? err.status : undefined;
    return `Bộ dịch báo lỗi${status ? ` (HTTP ${status})` : ''}: ${clip(err.message)}`;
  }

  if (err instanceof OpenAI.APIError) {
    if (err instanceof OpenAI.AuthenticationError) return 'Khóa API của bộ dịch không hợp lệ hoặc endpoint yêu cầu xác thực (HTTP 401).';
    if (err instanceof OpenAI.PermissionDeniedError) return 'Khóa API của bộ dịch không có quyền gọi model này (HTTP 403).';
    if (err instanceof OpenAI.NotFoundError) {
      return `Không tìm thấy model “${model}” hoặc endpoint của bộ dịch (HTTP 404). Kiểm tra Base URL (thường kết thúc bằng /v1) và tên model.`;
    }
    if (err instanceof OpenAI.RateLimitError) return 'Bộ dịch đang bị giới hạn tần suất (HTTP 429). Thử lại sau ít giây.';
    if (err instanceof OpenAI.APIConnectionTimeoutError) return 'Bộ dịch phản hồi quá lâu. Kiểm tra endpoint/mạng và thử lại.';
    if (err instanceof OpenAI.APIConnectionError) return `Không kết nối được tới bộ dịch (${where}). Kiểm tra Base URL, mạng hoặc server local đã chạy chưa.`;
    const status = typeof err.status === 'number' ? err.status : undefined;
    return `Bộ dịch báo lỗi${status ? ` (HTTP ${status})` : ''}: ${clip(err.message)}`;
  }
  if (err instanceof Error) return err.message || 'Lỗi không xác định khi gọi bộ dịch.';
  return 'Lỗi không xác định khi gọi bộ dịch.';
}

function createOpenAiTranslator(cfg: TranslatorRuntimeConfig): TranslatorClient {
  const client = new OpenAI({
    apiKey: cfg.apiKey?.trim() || 'not-needed',
    baseURL: cfg.baseUrl,
    timeout: 12_000,
    maxRetries: 0
  });
  const label = `Bộ dịch (${cfg.model} · ${hostOf(cfg.baseUrl)})`;
  const translate = async (text: string, source: string, target: string): Promise<string> => {
    const msgs = buildTranslatorMessages({ text, source, target, model: cfg.model, promptProfile: cfg.promptProfile });
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
    if (msgs.system) messages.push({ role: 'system', content: msgs.system });
    messages.push({ role: 'user', content: msgs.user });
    const params: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = { model: cfg.model, messages };
    if (cfg.local) params.temperature = 0;
    const completion = await client.chat.completions.create(params);
    const out = extractOpenAiContent(completion.choices?.[0]?.message?.content).trim();
    if (!out) throw new AiUserError('Bộ dịch trả về nội dung rỗng. Hãy thử lại hoặc đổi model.');
    return sanitizeTranslationOutput(out) || out;
  };
  return {
    label,
    translate: async (text, source, target) => {
      try {
        return await translate(text, source, target);
      } catch (err) {
        throw err instanceof AiUserError ? err : new AiUserError(mapTranslatorError(err, cfg));
      }
    },
    test: async () => {
      try {
        const out = await translate('Hello', 'en', 'vi');
        return { ok: true, message: `Kết nối dịch thành công (${cfg.model} · ${hostOf(cfg.baseUrl)}). Thử: "Hello" → "${clip(out, 80)}"` };
      } catch (err) {
        return { ok: false, message: mapTranslatorError(err, cfg) };
      }
    }
  };
}

function createAnthropicTranslator(cfg: TranslatorRuntimeConfig): TranslatorClient {
  const key = cfg.apiKey?.trim() || 'not-needed';
  const common = { timeout: 12_000, maxRetries: 0 };
  let client: Anthropic;
  if (cfg.official) {
    client = new Anthropic({ apiKey: key, ...common });
  } else {
    // Classic Anthropic-compatible gateways expect x-api-key; keep the Authorization header clear.
    const defaultHeaders = { 'x-api-key': key, Authorization: null } as unknown as Record<string, string>;
    client = new Anthropic({ apiKey: key, baseURL: cfg.baseUrl, defaultHeaders, ...common });
  }
  const label = `Bộ dịch (${cfg.model} · ${hostOf(cfg.baseUrl)})`;
  const translate = async (text: string, source: string, target: string): Promise<string> => {
    const msgs = buildTranslatorMessages({ text, source, target, model: cfg.model, promptProfile: cfg.promptProfile });
    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: cfg.model,
      max_tokens: 1024,
      messages: [{ role: 'user', content: msgs.user }]
    };
    if (msgs.system) params.system = msgs.system;
    const response = await client.messages.create(params);
    if (response.stop_reason === 'refusal') {
      throw new AiUserError('Bộ dịch đã từ chối dịch nội dung này.');
    }
    const out = extractAnthropicText(response.content).trim();
    if (!out) throw new AiUserError('Bộ dịch trả về nội dung rỗng. Hãy thử lại hoặc đổi model.');
    return sanitizeTranslationOutput(out) || out;
  };
  return {
    label,
    translate: async (text, source, target) => {
      try {
        return await translate(text, source, target);
      } catch (err) {
        throw err instanceof AiUserError ? err : new AiUserError(mapTranslatorError(err, cfg));
      }
    },
    test: async () => {
      try {
        const out = await translate('Hello', 'en', 'vi');
        return { ok: true, message: `Kết nối dịch thành công (${cfg.model} · ${hostOf(cfg.baseUrl)}). Thử: "Hello" → "${clip(out, 80)}"` };
      } catch (err) {
        return { ok: false, message: mapTranslatorError(err, cfg) };
      }
    }
  };
}

export function createTranslatorClient(cfg: TranslatorRuntimeConfig): TranslatorClient {
  const invalid = validateTranslatorConfig(cfg);
  if (invalid) {
    return {
      label: 'Bộ dịch',
      translate: async () => {
        throw new AiUserError(invalid);
      },
      test: async () => ({ ok: false, message: invalid })
    };
  }
  return cfg.protocol === 'anthropic' ? createAnthropicTranslator(cfg) : createOpenAiTranslator(cfg);
}

export async function testTranslator(input: TranslatorFormInput): Promise<{ ok: boolean; message: string }> {
  try {
    const cfg = buildTranslatorConfig(input);
    return await createTranslatorClient(cfg).test();
  } catch (err) {
    return { ok: false, message: mapTranslatorError(err) };
  }
}

export async function listTranslatorModels(req: TranslatorModelsRequest): Promise<string[]> {
  const prefs = loadPrefs();
  const isAnthropicCloud = req.source === 'cloud' && req.protocol === 'anthropic';
  if (isAnthropicCloud) {
    const baseUrl = normalizeAnthropicBaseUrl(req.baseUrl);
    const official = isOfficialAnthropicBaseUrl(baseUrl);
    const apiKey = req.apiKey?.trim() || getTranslatorCloudKey(prefs);
    if (official && !apiKey) throw new AiUserError('Chưa cấu hình khóa API cho bộ dịch. Nhập khóa để lấy danh sách model.');
    return listAnthropicModels({
      baseUrl,
      model: '',
      jsonMode: 'auto',
      authMode: 'x-api-key',
      official,
      apiKey: apiKey || null
    });
  }
  const baseUrl = normalizeOpenAiBaseUrl(req.baseUrl);
  if (!isHttpUrl(baseUrl)) {
    throw new AiUserError('Base URL của bộ dịch không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.');
  }
  const apiKey = req.apiKey?.trim() || (req.source === 'cloud' ? getTranslatorCloudKey(prefs) : null);
  return listOpenAiCompatibleModels({ baseUrl, model: '', jsonMode: 'auto', apiKey });
}
