import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  isLocalEndpoint,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '@shared/aiProvider';
import { buildLocalGuide, type LocalGuide } from '@shared/localGuide';
import type {
  AiProviderId,
  AnthropicAuthMode,
  AnthropicJsonMode,
  ConnectionTestRequest,
  CopilotStatus,
  OpenAiJsonMode,
  SettingsPublic
} from '@shared/types';
import { ANTHROPIC_PRESETS, OPENAI_PRESETS, type AiPreset } from '../../lib/aiPresets';
import { Icon } from '../Icon';
import { LocalGuidePanel } from '../LocalGuidePanel';
import { ModelPicker } from '../ModelPicker';
import type { SetDraftField, SettingsDraft } from './draft';
import { detectLocalTranslatorEngine } from './engine';
import { KeyStatusChip, TestLine } from './parts';

interface AiSettingsProps {
  draft: SettingsDraft;
  set: SetDraftField;
  settings: SettingsPublic;
}

export function AiSettings({ draft, set, settings }: AiSettingsProps) {
  const [showAnthropic, setShowAnthropic] = useState(false);
  const [showOpenai, setShowOpenai] = useState(false);
  const [showCopilot, setShowCopilot] = useState(false);
  const [copilotStatus, setCopilotStatus] = useState<CopilotStatus | null>(null);
  const [copilotStatusLoading, setCopilotStatusLoading] = useState(false);
  const [copilotStatusError, setCopilotStatusError] = useState<string | null>(null);
  const [copilotModels, setCopilotModels] = useState<string[]>([]);
  const [copilotModelsLoading, setCopilotModelsLoading] = useState(false);
  const [copilotModelsOpen, setCopilotModelsOpen] = useState(0);
  const [copilotModelsMessage, setCopilotModelsMessage] = useState<string | null>(null);
  const [copilotModelsError, setCopilotModelsError] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsOpenSignal, setModelsOpenSignal] = useState(0);
  const [modelsMessage, setModelsMessage] = useState<string | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [aiTest, setAiTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [guide, setGuide] = useState<LocalGuide | null>(null);

  const aiProvider = draft.aiProvider;
  const normalizedAnthropicBase = normalizeAnthropicBaseUrl(draft.anthropicBaseUrl);
  const normalizedOpenAiBase = normalizeOpenAiBaseUrl(draft.openaiBaseUrl);
  const anthropicOfficial = isOfficialAnthropicBaseUrl(normalizedAnthropicBase);
  const anthropicPreset = ANTHROPIC_PRESETS.find(
    (p) => normalizeAnthropicBaseUrl(p.baseUrl) === normalizedAnthropicBase
  );
  const openaiPreset = OPENAI_PRESETS.find((p) => normalizeOpenAiBaseUrl(p.baseUrl) === normalizedOpenAiBase);

  const activeBase = aiProvider === 'openai' ? normalizedOpenAiBase : aiProvider === 'anthropic' ? normalizedAnthropicBase : '';
  const activeModel = aiProvider === 'openai' ? draft.openaiModel : aiProvider === 'anthropic' ? draft.anthropicModel : draft.copilotModel;
  const isLocalEndpointBase = useMemo(() => (activeBase ? isLocalEndpoint(activeBase) : false), [activeBase]);
  const copilotModelOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ['auto', ...copilotModels]) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }, [copilotModels]);

  const refreshCopilotStatus = useCallback(async (tokenOverride?: string) => {
    setCopilotStatusLoading(true);
    setCopilotStatusError(null);
    try {
      const token = tokenOverride?.trim();
      const res = await window.vnote.ai.copilotStatus(token ? { token } : undefined);
      if (!res.ok) {
        setCopilotStatus(null);
        setCopilotStatusError(res.error);
        return;
      }
      setCopilotStatus(res.data);
      if (res.data.models && res.data.models.length > 0) setCopilotModels(res.data.models);
    } catch (err) {
      setCopilotStatusError(err instanceof Error ? err.message : 'Không kiểm tra được trạng thái GitHub Copilot.');
    } finally {
      setCopilotStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    if (aiProvider === 'copilot') void refreshCopilotStatus();
  }, [aiProvider, refreshCopilotStatus]);

  const resetModelList = () => {
    setModels([]);
    setModelsMessage(null);
    setModelsError(null);
  };

  const selectProvider = (next: AiProviderId) => {
    if (next === aiProvider) return;
    set('aiProvider', next);
    setAiTest(null);
    setTestError(null);
    resetModelList();
  };

  const applyAnthropicPreset = (preset: AiPreset) => {
    set('anthropicBaseUrl', preset.baseUrl);
    if (preset.setModel && preset.modelHint) set('anthropicModel', preset.modelHint);
    setAiTest(null);
    resetModelList();
  };

  const applyOpenAiPreset = (preset: AiPreset) => {
    set('openaiBaseUrl', preset.baseUrl);
    if (preset.setModel && preset.modelHint) set('openaiModel', preset.modelHint);
    setAiTest(null);
    resetModelList();
  };

  const handleFetchModels = async () => {
    setModelsLoading(true);
    resetModelList();
    try {
      const res =
        aiProvider === 'openai'
          ? await window.vnote.ai.listModels({
              provider: 'openai',
              baseUrl: normalizedOpenAiBase,
              apiKey: draft.openaiKey.trim() || undefined
            })
          : await window.vnote.ai.listModels({
              provider: 'anthropic',
              baseUrl: normalizedAnthropicBase,
              apiKey: draft.anthropicKey.trim() || undefined,
              authMode: anthropicOfficial ? undefined : draft.anthropicAuthMode
            });
      if (!res.ok) {
        setModelsError(res.error);
        return;
      }
      setModels(res.data);
      if (res.data.length > 0) setModelsOpenSignal((v) => v + 1);
      setModelsMessage(
        res.data.length > 0
          ? `Đã tải ${res.data.length} model. Chọn trong danh sách của ô Model hoặc nhập tay.`
          : 'Endpoint không trả về model nào. Hãy nhập tên model thủ công.'
      );
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Không lấy được danh sách model.');
    } finally {
      setModelsLoading(false);
    }
  };

  const resetCopilotModels = () => {
    setCopilotModelsMessage(null);
    setCopilotModelsError(null);
  };

  const handleFetchCopilotModels = async () => {
    setCopilotModelsLoading(true);
    resetCopilotModels();
    try {
      const res = await window.vnote.ai.listModels({
        provider: 'copilot',
        copilotToken: draft.copilotToken.trim() || undefined
      });
      if (!res.ok) {
        setCopilotModelsError(res.error);
        return;
      }
      setCopilotModels(res.data);
      if (res.data.length > 0) setCopilotModelsOpen((v) => v + 1);
      setCopilotModelsMessage(
        res.data.length > 0
          ? `Đã tải ${res.data.length} model Copilot. Chọn trong danh sách hoặc nhập tay.`
          : 'Tài khoản không trả về model nào. Hãy dùng "auto" hoặc nhập tay tên model.'
      );
      void refreshCopilotStatus(draft.copilotToken.trim() || undefined);
    } catch (err) {
      setCopilotModelsError(err instanceof Error ? err.message : 'Không lấy được danh sách model Copilot.');
    } finally {
      setCopilotModelsLoading(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setAiTest(null);
    setTestError(null);
    try {
      const req: ConnectionTestRequest =
        aiProvider === 'copilot'
          ? {
              aiProvider: 'copilot',
              copilotToken: draft.copilotToken.trim() || undefined,
              copilotModel: draft.copilotModel.trim() || 'auto'
            }
          : aiProvider === 'openai'
            ? {
                aiProvider: 'openai',
                openaiApiKey: draft.openaiKey.trim() || undefined,
                openaiBaseUrl: normalizedOpenAiBase,
                openaiModel: draft.openaiModel.trim()
              }
            : {
                aiProvider: 'anthropic',
                anthropicApiKey: draft.anthropicKey.trim() || undefined,
                anthropicBaseUrl: normalizedAnthropicBase,
                anthropicModel: draft.anthropicModel.trim(),
                anthropicAuthMode: anthropicOfficial ? undefined : draft.anthropicAuthMode
              };
      const res = await window.vnote.settings.test(req);
      if (res.ok) {
        if (res.data.ai) setAiTest(res.data.ai);
        else setTestError('Chưa có thông tin để kiểm tra. Hãy nhập khóa/cấu hình hoặc lưu trước.');
      } else {
        setTestError(res.error);
      }
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Không kiểm tra được kết nối.');
    } finally {
      setTesting(false);
    }
  };

  const openLocalGuide = () => {
    setGuide(
      buildLocalGuide({
        engine: detectLocalTranslatorEngine(activeBase),
        model: activeModel,
        distro: draft.localWslDistro || undefined
      })
    );
  };

  return (
    <>
      <section className="form-section" data-panel="ai">
        <div className="form-section-head">
          <span className="form-section-icon">
            <Icon name="shield" size={16} />
          </span>
          <div>
            <h3>Kết nối AI cho ghi chú &amp; gợi ý</h3>
            <p>
              Một kết nối đang dùng cho phần tóm tắt/gợi ý; cấu hình của từng họ được giữ lại khi chuyển qua lại. Khóa
              được mã hóa bằng Windows DPAPI (safeStorage) và chỉ lưu trên máy này.
            </p>
          </div>
        </div>

        <div className="provider-cards three" role="radiogroup" aria-label="Nhà cung cấp AI">
          <button
            type="button"
            role="radio"
            aria-checked={aiProvider === 'anthropic'}
            data-provider="anthropic"
            className={`provider-card ${aiProvider === 'anthropic' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('anthropic')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">Anthropic-compatible</span>
              <span className="provider-tag">Messages API</span>
              <span className="provider-card-desc">
                Claude chính thức (structured outputs + server-side fallback) hoặc gateway tương thích Anthropic.
              </span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={aiProvider === 'openai'}
            data-provider="openai"
            className={`provider-card ${aiProvider === 'openai' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('openai')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">OpenAI-compatible</span>
              <span className="provider-tag">Chat Completions</span>
              <span className="provider-card-desc">
                OpenAI, OpenRouter, Qwen (DashScope), Ollama/LM Studio, DeepSeek, Gemini, Groq… qua endpoint tương thích.
              </span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={aiProvider === 'copilot'}
            data-provider="copilot"
            className={`provider-card ${aiProvider === 'copilot' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('copilot')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">GitHub Copilot (SDK)</span>
              <span className="provider-tag">Copilot subscription</span>
              <span className="provider-card-desc">
                Dùng model Copilot qua Copilot SDK chính thức cho ghi chú &amp; gợi ý. Không dùng cho STT/ASR hay dịch
                realtime.
              </span>
            </span>
          </button>
        </div>

        {aiProvider === 'anthropic' ? (
          <div className="provider-panel" data-provider-panel="anthropic">
            <div className="preset-row">
              <span className="preset-label">Điền nhanh:</span>
              {ANTHROPIC_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-chip ${anthropicPreset?.id === preset.id ? 'is-active' : ''}`}
                  onClick={() => applyAnthropicPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="form-row two">
              <div className="field">
                <label htmlFor="anthropic-base-url">Base URL</label>
                <input
                  id="anthropic-base-url"
                  className="input"
                  value={draft.anthropicBaseUrl}
                  onChange={(e) => {
                    set('anthropicBaseUrl', e.target.value);
                    setAiTest(null);
                  }}
                  placeholder="https://api.anthropic.com"
                  spellCheck={false}
                  autoComplete="off"
                />
                <span className="field-hint">
                  {anthropicOfficial
                    ? 'Endpoint Anthropic chính thức: dùng structured outputs, effort và server-side fallback.'
                    : 'Endpoint tùy chỉnh (không gồm /v1). Ứng dụng sẽ gọi {Base URL}/v1/messages.'}
                </span>
              </div>
              <div className="field">
                <label htmlFor="anthropic-model">Model</label>
                <div className="input-with-actions">
                  <ModelPicker
                    id="anthropic-model"
                    value={draft.anthropicModel}
                    onChange={(v) => {
                      set('anthropicModel', v);
                      setAiTest(null);
                    }}
                    options={models}
                    openSignal={modelsOpenSignal}
                    placeholder={`vd: ${anthropicPreset?.modelHint || 'claude-opus-5-6'}`}
                    ariaLabel="Model Anthropic-compatible"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-fetch-models"
                    onClick={() => void handleFetchModels()}
                    disabled={modelsLoading}
                    title="Lấy danh sách model từ endpoint"
                  >
                    {modelsLoading ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
                    {modelsLoading ? 'Đang tải…' : 'Lấy model'}
                  </button>
                </div>
              </div>
            </div>

            <div className="key-field">
              <div className="key-field-head">
                <label htmlFor="anthropic-key">API Key{anthropicOfficial ? ' (Claude)' : ''}</label>
                <KeyStatusChip
                  source={draft.clearAnthropic ? null : settings.anthropicKeySource}
                  hint={settings.anthropicKeyHint}
                  cleared={draft.clearAnthropic}
                  optional={!anthropicOfficial}
                />
              </div>
              <div className="input-with-actions">
                <input
                  id="anthropic-key"
                  className="input"
                  type={showAnthropic ? 'text' : 'password'}
                  value={draft.anthropicKey}
                  onChange={(e) => {
                    set('anthropicKey', e.target.value);
                    if (e.target.value) set('clearAnthropic', false);
                  }}
                  placeholder={
                    settings.hasAnthropicKey && !draft.clearAnthropic
                      ? 'Nhập khóa mới để thay thế khóa hiện tại…'
                      : anthropicOfficial
                        ? 'Dán khóa Claude API (sk-ant-…)'
                        : 'Dán khóa API (bỏ trống nếu gateway không cần khóa)'
                  }
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowAnthropic((v) => !v)}
                  title={showAnthropic ? 'Ẩn khóa' : 'Hiện khóa'}
                  aria-label={showAnthropic ? 'Ẩn khóa Anthropic' : 'Hiện khóa Anthropic'}
                >
                  <Icon name={showAnthropic ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              <div className="key-field-foot">
                <span>
                  {anthropicOfficial ? (
                    <>
                      Dùng cho Claude API chính thức (Messages API).{' '}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => void window.vnote.app.openExternal('https://platform.claude.com')}
                      >
                        Lấy khóa tại platform.claude.com
                      </button>
                    </>
                  ) : (
                    'Áp dụng cho endpoint Anthropic-compatible tùy chỉnh; bỏ trống nếu gateway không cần khóa.'
                  )}
                </span>
                {settings.anthropicKeySource === 'settings' && (
                  <button
                    type="button"
                    className="link-btn is-danger"
                    onClick={() => {
                      set('clearAnthropic', !draft.clearAnthropic);
                      if (!draft.clearAnthropic) set('anthropicKey', '');
                    }}
                  >
                    {draft.clearAnthropic ? 'Hoàn tác' : 'Xóa khóa đã lưu'}
                  </button>
                )}
              </div>
            </div>

            <div className="form-row two">
              <div className="field">
                <label htmlFor="anthropic-json-mode">Định dạng JSON</label>
                <select
                  id="anthropic-json-mode"
                  className="select"
                  value={draft.anthropicJsonMode}
                  onChange={(e) => set('anthropicJsonMode', e.target.value as AnthropicJsonMode)}
                >
                  <option value="auto">Tự động (khuyến nghị)</option>
                  <option value="json_schema">Structured output</option>
                  <option value="none">Chỉ nhắc trong prompt</option>
                </select>
              </div>
              {!anthropicOfficial && (
                <div className="field">
                  <label htmlFor="anthropic-auth-mode">Kiểu xác thực</label>
                  <select
                    id="anthropic-auth-mode"
                    className="select"
                    value={draft.anthropicAuthMode}
                    onChange={(e) => set('anthropicAuthMode', e.target.value as AnthropicAuthMode)}
                  >
                    <option value="x-api-key">x-api-key (chuẩn Anthropic)</option>
                    <option value="bearer">Authorization: Bearer</option>
                  </select>
                </div>
              )}
            </div>
            <span className="field-hint provider-mode-hint">
              {draft.anthropicJsonMode === 'auto'
                ? anthropicOfficial
                  ? 'Tự động: ưu tiên structured output của Claude; nếu tham số bị từ chối sẽ tự hạ xuống yêu cầu tương thích.'
                  : 'Tự động: thử output_config.format, nếu gateway không hỗ trợ sẽ tự chuyển sang JSON trong prompt.'
                : draft.anthropicJsonMode === 'json_schema'
                  ? 'Gửi cấu trúc JSON cho API (structured outputs).'
                  : 'Không gửi cấu trúc JSON; chỉ nhắc model trả về JSON trong prompt.'}
            </span>
          </div>
        ) : aiProvider === 'openai' ? (
          <div className="provider-panel" data-provider-panel="openai">
            <div className="preset-row">
              <span className="preset-label">Điền nhanh:</span>
              {OPENAI_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-chip ${openaiPreset?.id === preset.id ? 'is-active' : ''}`}
                  onClick={() => applyOpenAiPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="form-row two">
              <div className="field">
                <label htmlFor="openai-base-url">Base URL</label>
                <input
                  id="openai-base-url"
                  className="input"
                  value={draft.openaiBaseUrl}
                  onChange={(e) => {
                    set('openaiBaseUrl', e.target.value);
                    setAiTest(null);
                  }}
                  placeholder="https://api.openai.com/v1"
                  spellCheck={false}
                  autoComplete="off"
                />
                <span className="field-hint">
                  Thường kết thúc bằng /v1. Ứng dụng sẽ gọi {'{Base URL}'}/chat/completions.
                </span>
              </div>
              <div className="field">
                <label htmlFor="openai-model">Model</label>
                <div className="input-with-actions">
                  <ModelPicker
                    id="openai-model"
                    value={draft.openaiModel}
                    onChange={(v) => {
                      set('openaiModel', v);
                      setAiTest(null);
                    }}
                    options={models}
                    openSignal={modelsOpenSignal}
                    placeholder={openaiPreset ? `vd: ${openaiPreset.modelHint}` : 'Nhập tên model…'}
                    ariaLabel="Model OpenAI-compatible"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-fetch-models"
                    onClick={() => void handleFetchModels()}
                    disabled={modelsLoading}
                    title="Lấy danh sách model từ endpoint"
                  >
                    {modelsLoading ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
                    {modelsLoading ? 'Đang tải…' : 'Lấy model'}
                  </button>
                </div>
              </div>
            </div>

            <div className="key-field">
              <div className="key-field-head">
                <label htmlFor="openai-key">API Key (không bắt buộc với endpoint local)</label>
                <KeyStatusChip
                  source={draft.clearOpenai ? null : settings.openaiKeySource}
                  hint={settings.openaiKeyHint}
                  cleared={draft.clearOpenai}
                  optional
                />
              </div>
              <div className="input-with-actions">
                <input
                  id="openai-key"
                  className="input"
                  type={showOpenai ? 'text' : 'password'}
                  value={draft.openaiKey}
                  onChange={(e) => {
                    set('openaiKey', e.target.value);
                    if (e.target.value) set('clearOpenai', false);
                  }}
                  placeholder={
                    settings.hasOpenAiKey && !draft.clearOpenai
                      ? 'Nhập khóa mới để thay thế khóa hiện tại…'
                      : 'Dán khóa API (bỏ trống nếu endpoint không cần khóa)'
                  }
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowOpenai((v) => !v)}
                  title={showOpenai ? 'Ẩn khóa' : 'Hiện khóa'}
                  aria-label={showOpenai ? 'Ẩn khóa OpenAI-compatible' : 'Hiện khóa OpenAI-compatible'}
                >
                  <Icon name={showOpenai ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              <div className="key-field-foot">
                <span>
                  Hoạt động với OpenAI, OpenRouter, Qwen (DashScope), DeepSeek, Gemini, Groq, Ollama/LM Studio… Endpoint local như
                  Ollama/LM Studio thường không cần khóa.
                </span>
                {settings.openaiKeySource === 'settings' && (
                  <button
                    type="button"
                    className="link-btn is-danger"
                    onClick={() => {
                      set('clearOpenai', !draft.clearOpenai);
                      if (!draft.clearOpenai) set('openaiKey', '');
                    }}
                  >
                    {draft.clearOpenai ? 'Hoàn tác' : 'Xóa khóa đã lưu'}
                  </button>
                )}
              </div>
            </div>

            <div className="form-row two">
              <div className="field">
                <label htmlFor="openai-json-mode">Định dạng JSON</label>
                <select
                  id="openai-json-mode"
                  className="select"
                  value={draft.openaiJsonMode}
                  onChange={(e) => set('openaiJsonMode', e.target.value as OpenAiJsonMode)}
                >
                  <option value="auto">Tự động (khuyến nghị)</option>
                  <option value="json_schema">JSON Schema</option>
                  <option value="json_object">JSON Object</option>
                  <option value="none">Không dùng — chỉ nhắc trong prompt</option>
                </select>
              </div>
              <div className="field">
                <span className="field-hint provider-mode-hint">
                  Tự động thử lần lượt JSON Schema → JSON Object → chỉ nhắc JSON, phù hợp với mọi endpoint tương thích
                  OpenAI.
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="provider-panel" data-provider-panel="copilot">
            <div className="copilot-status-box" data-testid="copilot-status">
              <div className="copilot-status-head">
                <div className="copilot-status-line">
                  {copilotStatusLoading ? (
                    <>
                      <span className="spinner spinner-sm" aria-hidden="true" /> Đang kiểm tra GitHub Copilot…
                    </>
                  ) : copilotStatus ? (
                    <>
                      <Icon name={copilotStatus.authenticated ? 'checkCircle' : 'alert'} size={15} />
                      <span>{copilotStatus.message}</span>
                    </>
                  ) : (
                    <>
                      <Icon name="info" size={15} />
                      <span>Chưa kiểm tra được trạng thái GitHub Copilot.</span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-small btn-secondary"
                  data-testid="copilot-status-refresh"
                  onClick={() => void refreshCopilotStatus(draft.copilotToken.trim() || undefined)}
                  disabled={copilotStatusLoading}
                >
                  {copilotStatusLoading ? (
                    <span className="spinner spinner-sm" aria-hidden="true" />
                  ) : (
                    <Icon name="refresh" size={13} />
                  )}
                  Làm mới
                </button>
              </div>
              {copilotStatus && (
                <div className="chip-line">
                  <span className={`chip ${copilotStatus.authenticated ? 'chip-ok' : 'chip-neutral'}`}>
                    <Icon name={copilotStatus.authenticated ? 'checkCircle' : 'info'} size={12} />
                    {copilotStatus.authenticated
                      ? `Đăng nhập: ${
                          copilotStatus.authSource === 'stored-token'
                            ? 'token đã lưu'
                            : copilotStatus.authSource === 'env'
                              ? 'biến môi trường'
                              : 'Copilot CLI'
                        }${copilotStatus.login ? ` · ${copilotStatus.login}` : ''}`
                      : 'Chưa đăng nhập'}
                  </span>
                  <span className={`chip ${copilotStatus.runtimeAvailable ? 'chip-info' : 'chip-neutral'}`}>
                    <Icon name="monitor" size={12} />
                    {copilotStatus.runtimeAvailable ? 'Copilot runtime sẵn sàng' : 'Thiếu Copilot runtime'}
                  </span>
                  {copilotStatus.quota?.map((q) => {
                    const label =
                      q.type === 'premium_interactions'
                        ? 'Premium requests'
                        : q.type === 'chat'
                          ? 'Chat'
                          : q.type === 'completions'
                            ? 'Completions'
                            : q.type;
                    const detail = q.unlimited
                      ? 'không giới hạn'
                      : typeof q.entitlement === 'number' && typeof q.used === 'number' && q.entitlement >= 0
                        ? `còn ${Math.max(0, q.entitlement - q.used)}/${q.entitlement}`
                        : typeof q.used === 'number'
                          ? `đã dùng ${q.used}`
                          : typeof q.remainingPercent === 'number'
                            ? `còn ${q.remainingPercent}%`
                            : '';
                    return (
                      <span key={q.type} className="chip chip-neutral" data-testid={`copilot-quota-${q.type}`}>
                        <Icon name="zap" size={12} />
                        {label}
                        {detail ? `: ${detail}` : ''}
                        {q.resetDate ? ` · reset ${String(q.resetDate).slice(0, 10)}` : ''}
                      </span>
                    );
                  })}
                </div>
              )}
              {copilotStatusError && (
                <div className="inline-error is-flat" role="alert">
                  <Icon name="alert" size={14} />
                  <span>{copilotStatusError}</span>
                </div>
              )}
            </div>

            <div className="key-field">
              <div className="key-field-head">
                <label htmlFor="copilot-token">GitHub token (tùy chọn)</label>
                <KeyStatusChip
                  source={draft.clearCopilot ? null : settings.copilotTokenSource}
                  hint={settings.copilotTokenHint}
                  cleared={draft.clearCopilot}
                  optional
                />
              </div>
              <div className="input-with-actions">
                <input
                  id="copilot-token"
                  className="input"
                  type={showCopilot ? 'text' : 'password'}
                  value={draft.copilotToken}
                  onChange={(e) => {
                    set('copilotToken', e.target.value);
                    if (e.target.value) set('clearCopilot', false);
                    setAiTest(null);
                  }}
                  placeholder={
                    settings.hasCopilotToken && !draft.clearCopilot
                      ? 'Nhập token mới để thay thế token hiện tại…'
                      : 'github_pat_… (fine-grained PAT có quyền Copilot Requests)'
                  }
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowCopilot((v) => !v)}
                  title={showCopilot ? 'Ẩn token' : 'Hiện token'}
                  aria-label={showCopilot ? 'Ẩn token GitHub Copilot' : 'Hiện token GitHub Copilot'}
                >
                  <Icon name={showCopilot ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              <div className="key-field-foot">
                <span>
                  Tạo <strong>fine-grained PAT</strong> thuộc tài khoản cá nhân, mục Account permissions →{' '}
                  <strong>Copilot Requests</strong>. Classic PAT (<code>ghp_…</code>) không được hỗ trợ.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void window.vnote.app.openExternal('https://github.com/settings/personal-access-tokens/new')}
                  >
                    Tạo token tại github.com
                  </button>
                  . Có thể bỏ trống ô này nếu đã đăng nhập Copilot CLI bằng <code>copilot login</code> trên máy (VNote dùng
                  phiên đăng nhập sẵn có).
                </span>
                {settings.copilotTokenSource === 'settings' && (
                  <button
                    type="button"
                    className="link-btn is-danger"
                    onClick={() => {
                      set('clearCopilot', !draft.clearCopilot);
                      if (!draft.clearCopilot) set('copilotToken', '');
                    }}
                  >
                    {draft.clearCopilot ? 'Hoàn tác' : 'Xóa token đã lưu'}
                  </button>
                )}
              </div>
            </div>

            <div className="form-row two">
              <div className="field">
                <label htmlFor="copilot-model">Model</label>
                <div className="input-with-actions">
                  <ModelPicker
                    id="copilot-model"
                    value={draft.copilotModel}
                    onChange={(v) => {
                      set('copilotModel', v);
                      setAiTest(null);
                    }}
                    options={copilotModelOptions}
                    openSignal={copilotModelsOpen}
                    placeholder="auto"
                    ariaLabel="Model GitHub Copilot"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-fetch-models"
                    onClick={() => void handleFetchCopilotModels()}
                    disabled={copilotModelsLoading}
                    title="Lấy danh sách model từ tài khoản Copilot"
                  >
                    {copilotModelsLoading ? (
                      <span className="spinner spinner-sm" aria-hidden="true" />
                    ) : (
                      <Icon name="refresh" size={14} />
                    )}
                    {copilotModelsLoading ? 'Đang tải…' : 'Lấy model'}
                  </button>
                </div>
                <span className="field-hint">
                  <code>auto</code> để Copilot tự chọn model theo tác vụ; có thể chọn trong danh sách hoặc nhập tay tên
                  model. Danh sách/model khả dụng phụ thuộc gói Copilot và chính sách tổ chức.
                </span>
              </div>
              <div className="field">
                <span className="field-label">Phạm vi sử dụng</span>
                <p className="field-hint">
                  Chỉ dùng cho <strong>ghi chú &amp; gợi ý AI</strong> (mỗi lần cập nhật tốn một request/AI credits của gói
                  Copilot; xem quota ở trên). Copilot <strong>không có model STT/ASR</strong> nên không dùng cho phiên dịch
                  realtime — phần đó vẫn dùng Soniox / OpenAI-compatible STT / Local ASR.
                </p>
              </div>
            </div>

            {copilotModelsMessage && (
              <div className="model-list-note">
                <Icon name="checkCircle" size={13} />
                {copilotModelsMessage}
              </div>
            )}
            {copilotModelsError && (
              <div className="inline-error is-flat" role="alert">
                <Icon name="alert" size={14} />
                <span>{copilotModelsError}</span>
              </div>
            )}
          </div>
        )}

        {modelsMessage && (
          <div className="model-list-note">
            <Icon name="checkCircle" size={13} />
            {modelsMessage}
          </div>
        )}
        {modelsError && (
          <div className="inline-error is-flat" role="alert">
            <Icon name="alert" size={14} />
            <span>{modelsError}</span>
          </div>
        )}

        {isLocalEndpointBase && (
          <div className="model-list-note">
            <Icon name="info" size={13} />
            Endpoint AI này đang trỏ tới máy local. Bạn có thể dùng chung server với bộ dịch (Ollama, LM Studio, vLLM,
            llama.cpp…).
            <button type="button" className="link-btn" onClick={openLocalGuide}>
              Hướng dẫn cài &amp; kết nối local
            </button>
          </div>
        )}

        <div className="form-row two">
          <div className="field">
            <span className="field-label">Kiểm tra kết nối AI</span>
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="ai-test-btn"
              onClick={() => void handleTest()}
              disabled={testing}
            >
              {testing ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="zap" size={15} />}
              {testing ? 'Đang kiểm tra…' : 'Kiểm tra kết nối AI'}
            </button>
          </div>
        </div>
        {testError && (
          <div className="inline-error is-flat" role="alert">
            <Icon name="alert" size={14} />
            <span>{testError}</span>
          </div>
        )}
        <TestLine test={aiTest} testId="ai-test-result" />
      </section>

      {guide && <LocalGuidePanel guide={guide} distro={draft.localWslDistro || undefined} onClose={() => setGuide(null)} />}
    </>
  );
}

