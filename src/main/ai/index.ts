import {
  isAiProviderConfigured,
  isHttpUrl,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '../../shared/aiProvider';
import type {
  AnalyzeRequest,
  AnalyzeResponse,
  ConnectionTestRequest,
  ModelListRequest,
  SelectionAssistRequest,
  SelectionAssistResult
} from '../../shared/types';
import type { CopilotStatus } from '../../shared/types';
import {
  getAnthropicCustomKey,
  getCopilotTokenInfo,
  getOpenAiKey,
  getStoredAnthropicKey,
  hasAnthropicCredentials,
  loadPrefs
} from '../settings';
import {
  analyzeWithCopilot,
  askWithCopilot,
  getCopilotStatus,
  listCopilotModels,
  testCopilotConnection,
  type CopilotRuntimeConfig
} from './copilot';
import {
  analyzeWithAnthropic,
  askWithAnthropic,
  listAnthropicModels,
  testAnthropicCompatible,
  type AnthropicRuntimeConfig
} from './anthropic';
import {
  analyzeWithOpenAiCompatible,
  askWithOpenAiCompatible,
  listOpenAiCompatibleModels,
  testOpenAiCompatible,
  type OpenAiRuntimeConfig
} from './openaiCompatible';
import { briefOutputLanguages, buildAnalysisPrompt, buildSystemPrompt, type AnalysisPrompt, type PlainPrompt } from './prompt';
import {
  buildSelectionAskPrompt,
  buildSelectionTranslatePrompt,
  clampSelectionText,
  resolveSelectionLanguages
} from './selection';
import { AiUserError, type PlainAnswer } from './schema';
import {
  createTranslatorClient,
  resolveTranslatorConfig,
  validateTranslatorConfig
} from '../realtime/translatorClient';

export { AiUserError, AnalysisRefusalError, SchemaFailureError } from './schema';

function openAiConfigFromPrefs(apiKeyOverride?: string): OpenAiRuntimeConfig {
  const prefs = loadPrefs();
  return {
    baseUrl: normalizeOpenAiBaseUrl(prefs.openaiBaseUrl),
    model: prefs.openaiModel.trim(),
    jsonMode: prefs.openaiJsonMode,
    apiKey: apiKeyOverride?.trim() || getOpenAiKey()
  };
}

function anthropicConfigFromPrefs(apiKeyOverride?: string): AnthropicRuntimeConfig {
  const prefs = loadPrefs();
  const baseUrl = normalizeAnthropicBaseUrl(prefs.anthropicBaseUrl);
  const official = isOfficialAnthropicBaseUrl(baseUrl);
  return {
    baseUrl,
    model: prefs.anthropicModel.trim(),
    jsonMode: prefs.anthropicJsonMode,
    authMode: official ? 'x-api-key' : prefs.anthropicAuthMode,
    official,
    apiKey: apiKeyOverride?.trim() || (official ? getStoredAnthropicKey() : getAnthropicCustomKey())
  };
}

function copilotConfigFromPrefs(tokenOverride?: string, modelOverride?: string): CopilotRuntimeConfig {
  const prefs = loadPrefs();
  const model = (modelOverride ?? prefs.copilotModel).trim() || 'auto';
  const override = tokenOverride?.trim();
  if (override) return { model, token: override, tokenSource: 'stored' };
  const info = getCopilotTokenInfo();
  return { model, token: info.token, tokenSource: info.source };
}

export function getCopilotStatusFromPrefs(tokenOverride?: string): Promise<CopilotStatus> {
  return getCopilotStatus(copilotConfigFromPrefs(tokenOverride));
}

export function mapAiError(err: unknown): string {
  if (err instanceof AiUserError) return err.message;
  if (err instanceof Error) return err.message || 'Lỗi không xác định khi gọi nhà cung cấp AI.';
  return 'Lỗi không xác định khi gọi nhà cung cấp AI.';
}

export async function analyzeMeeting(req: AnalyzeRequest): Promise<AnalyzeResponse> {
  const prefs = loadPrefs();
  const output = briefOutputLanguages(req.brief);
  const prompt: AnalysisPrompt = {
    system: buildSystemPrompt(output),
    user: buildAnalysisPrompt(req),
    output
  };
  const startedAt = Date.now();

  if (prefs.aiProvider === 'copilot') {
    if (!prefs.copilotModel.trim()) {
      throw new AiUserError('Chưa cấu hình model cho GitHub Copilot. Mở Cài đặt để nhập model hoặc dùng "auto".');
    }
    const result = await analyzeWithCopilot(prompt, req.mode, copilotConfigFromPrefs());
    return { ...result, provider: 'copilot', elapsedMs: Date.now() - startedAt };
  }

  if (prefs.aiProvider === 'openai') {
    const cfg = openAiConfigFromPrefs();
    if (!isHttpUrl(cfg.baseUrl)) {
      throw new AiUserError('Base URL của OpenAI-compatible không hợp lệ. Mở Cài đặt để kiểm tra lại.');
    }
    if (!cfg.model) {
      throw new AiUserError('Chưa cấu hình model cho OpenAI-compatible. Mở Cài đặt để nhập model.');
    }
    const result = await analyzeWithOpenAiCompatible(prompt, req.mode, cfg);
    return { ...result, provider: 'openai', elapsedMs: Date.now() - startedAt };
  }

  const cfg = anthropicConfigFromPrefs();
  if (!isHttpUrl(cfg.baseUrl)) {
    throw new AiUserError('Base URL của Anthropic-compatible không hợp lệ. Mở Cài đặt để kiểm tra lại.');
  }
  if (!cfg.model) {
    throw new AiUserError('Chưa cấu hình model cho Anthropic-compatible. Mở Cài đặt để nhập model.');
  }
  if (cfg.official && !hasAnthropicCredentials()) {
    throw new AiUserError('Chưa cấu hình khóa Claude API. Mở Cài đặt để nhập khóa.');
  }
  const result = await analyzeWithAnthropic(prompt, req.mode, cfg);
  return { ...result, provider: 'anthropic', elapsedMs: Date.now() - startedAt };
}

/** Plain-text answer from the currently selected AI notes provider (no JSON schema). */
async function askAiPlain(prompt: PlainPrompt, prefs: ReturnType<typeof loadPrefs>): Promise<PlainAnswer> {
  if (prefs.aiProvider === 'copilot') {
    if (!prefs.copilotModel.trim()) {
      throw new AiUserError('Chưa cấu hình model cho GitHub Copilot. Mở Cài đặt để nhập model hoặc dùng "auto".');
    }
    return askWithCopilot(prompt, copilotConfigFromPrefs());
  }
  if (prefs.aiProvider === 'openai') {
    const cfg = openAiConfigFromPrefs();
    if (!isHttpUrl(cfg.baseUrl)) throw new AiUserError('Base URL của OpenAI-compatible không hợp lệ. Mở Cài đặt để kiểm tra lại.');
    if (!cfg.model) throw new AiUserError('Chưa cấu hình model cho OpenAI-compatible. Mở Cài đặt để nhập model.');
    return askWithOpenAiCompatible(prompt, cfg);
  }
  const cfg = anthropicConfigFromPrefs();
  if (!isHttpUrl(cfg.baseUrl)) throw new AiUserError('Base URL của Anthropic-compatible không hợp lệ. Mở Cài đặt để kiểm tra lại.');
  if (!cfg.model) throw new AiUserError('Chưa cấu hình model cho Anthropic-compatible. Mở Cài đặt để nhập model.');
  if (cfg.official && !hasAnthropicCredentials()) {
    throw new AiUserError('Chưa cấu hình khóa Claude API. Mở Cài đặt để nhập khóa.');
  }
  return askWithAnthropic(prompt, cfg);
}

/**
 * Selection assist: translate a highlighted excerpt or ask the AI about it.
 * Translation uses the configured realtime translator when it is usable, then falls back to the
 * AI notes provider; questions always go to the AI notes provider.
 */
export async function assistSelection(req: SelectionAssistRequest): Promise<SelectionAssistResult> {
  if (!req || (req.mode !== 'translate' && req.mode !== 'ask')) {
    throw new AiUserError('Yêu cầu hỗ trợ không hợp lệ.');
  }
  const text = clampSelectionText(req.text);
  if (!text) throw new AiUserError('Hãy bôi đen (chọn) một đoạn văn trước khi dùng tính năng này.');
  const prefs = loadPrefs();
  const aiReady = isAiProviderConfigured(prefs, hasAnthropicCredentials());

  if (req.mode === 'translate') {
    const { sourceLang, targetLang } = resolveSelectionLanguages(text, prefs);
    const translatorCfg = resolveTranslatorConfig(prefs);
    const invalid = validateTranslatorConfig(translatorCfg);
    // The shared translator belongs to OpenAI-compatible STT / Local setups; Soniox-only users
    // only use it when they explicitly configured a cloud translator.
    const translatorPossible = !invalid && (prefs.realtimeProvider !== 'soniox' || prefs.translatorSource === 'cloud');
    let translatorError: unknown = null;
    if (translatorPossible) {
      try {
        const out = (await createTranslatorClient(translatorCfg).translate(text, sourceLang, targetLang)).trim();
        if (out) {
          return { mode: 'translate', text: out, sourceLang, targetLang, provider: 'translator', model: translatorCfg.model };
        }
      } catch (err) {
        translatorError = err;
      }
    }
    if (aiReady) {
      const answer = await askAiPlain(buildSelectionTranslatePrompt(text, sourceLang, targetLang), prefs);
      return { mode: 'translate', text: answer.text, sourceLang, targetLang, provider: 'ai', model: answer.model };
    }
    if (translatorError instanceof AiUserError) throw translatorError;
    if (translatorError) {
      throw new AiUserError(translatorError instanceof Error ? translatorError.message : 'Không dịch được đoạn đã chọn.');
    }
    if (invalid) {
      throw new AiUserError(`${invalid} Hoặc cấu hình nhà cung cấp AI trong Cài đặt → Ghi chú AI.`);
    }
    throw new AiUserError('Chưa cấu hình bộ dịch hoặc nhà cung cấp AI. Mở Cài đặt để thiết lập.');
  }

  const question = String(req.question ?? '').trim();
  if (!question) throw new AiUserError('Hãy nhập câu hỏi cho AI.');
  if (!aiReady) throw new AiUserError('Chưa cấu hình nhà cung cấp AI để hỏi đáp. Mở Cài đặt → Ghi chú AI.');
  const answer = await askAiPlain(buildSelectionAskPrompt({ ...req, text, question }), prefs);
  return { mode: 'ask', text: answer.text, model: answer.model };
}

export async function testAiConnection(req: ConnectionTestRequest): Promise<{ ok: boolean; message: string }> {
  if (req.aiProvider === 'copilot') {
    return testCopilotConnection(copilotConfigFromPrefs(req.copilotToken, req.copilotModel));
  }
  if (req.aiProvider === 'openai') {
    const cfg = openAiConfigFromPrefs(req.openaiApiKey);
    if (req.openaiBaseUrl !== undefined) cfg.baseUrl = normalizeOpenAiBaseUrl(req.openaiBaseUrl);
    if (req.openaiModel !== undefined) cfg.model = req.openaiModel.trim();
    return testOpenAiCompatible(cfg);
  }

  const prefs = loadPrefs();
  const baseUrl = normalizeAnthropicBaseUrl(req.anthropicBaseUrl ?? prefs.anthropicBaseUrl);
  const official = isOfficialAnthropicBaseUrl(baseUrl);
  const key = req.anthropicApiKey?.trim() || (official ? getStoredAnthropicKey() : getAnthropicCustomKey());
  if (official && !key && !hasAnthropicCredentials()) {
    return { ok: false, message: 'Chưa cấu hình khóa Claude API. Nhập khóa để kiểm tra kết nối.' };
  }
  const cfg: AnthropicRuntimeConfig = {
    baseUrl,
    model: (req.anthropicModel ?? prefs.anthropicModel).trim(),
    jsonMode: prefs.anthropicJsonMode,
    authMode: official ? 'x-api-key' : (req.anthropicAuthMode ?? prefs.anthropicAuthMode),
    official,
    apiKey: key
  };
  return testAnthropicCompatible(cfg);
}

export async function listAiModels(req: ModelListRequest): Promise<string[]> {
  if (req.provider === 'copilot') {
    return listCopilotModels(copilotConfigFromPrefs(req.copilotToken));
  }
  const prefs = loadPrefs();
  if (req.provider === 'openai') {
    const cfg: OpenAiRuntimeConfig = {
      baseUrl: normalizeOpenAiBaseUrl(req.baseUrl ?? prefs.openaiBaseUrl),
      model: '',
      jsonMode: 'auto',
      apiKey: req.apiKey?.trim() || getOpenAiKey()
    };
    if (!isHttpUrl(cfg.baseUrl)) {
      throw new AiUserError('Base URL không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.');
    }
    return listOpenAiCompatibleModels(cfg);
  }

  const baseUrl = normalizeAnthropicBaseUrl(req.baseUrl ?? prefs.anthropicBaseUrl);
  const official = isOfficialAnthropicBaseUrl(baseUrl);
  const key = req.apiKey?.trim() || (official ? getStoredAnthropicKey() : getAnthropicCustomKey());
  if (official && !key && !hasAnthropicCredentials()) {
    throw new AiUserError('Chưa cấu hình khóa Claude API. Nhập khóa để lấy danh sách model.');
  }
  if (!isHttpUrl(baseUrl)) {
    throw new AiUserError('Base URL không hợp lệ. Nhập URL http(s), ví dụ https://api.anthropic.com.');
  }
  const cfg: AnthropicRuntimeConfig = {
    baseUrl,
    model: '',
    jsonMode: 'auto',
    authMode: official ? 'x-api-key' : (req.authMode ?? prefs.anthropicAuthMode),
    official,
    apiKey: key
  };
  return listAnthropicModels(cfg);
}
