import { useCallback, useEffect, useState } from 'react';
import {
  isHttpUrl,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '@shared/aiProvider';
import { LANGUAGES, languageOptionLabel, normalizeLanguageCode } from '@shared/languages';
import { shortLang } from '@shared/labels';
import { isOfficialOpenAiBaseUrl } from '@shared/realtimeConfig';
import type {
  EndpointMode,
  LocalEnvironmentStatus,
  SettingsPatch,
  SettingsPublic,
  SystemAudioApp
} from '@shared/types';
import type { Notify } from '../hooks/useAudioSession';
import { AiSettings } from './settings/AiSettings';
import { RealtimeSettings } from './settings/RealtimeSettings';
import { draftFromSettings, patchFromDraft, type SetDraftField, type SettingsDraft } from './settings/draft';
import { Icon } from './Icon';

interface MicDevice {
  deviceId: string;
  label: string;
}

export type SettingsTab = 'realtime' | 'ai' | 'meeting' | 'analysis';

interface SettingsModalProps {
  settings: SettingsPublic;
  micDevices: MicDevice[];
  onRefreshDevices: () => void;
  onClose: () => void;
  onSaved: (next: SettingsPublic) => void;
  notify: Notify;
  initialTab?: SettingsTab;
  sessionActive: boolean;
  localStatus: LocalEnvironmentStatus | null;
  onRefreshLocal: () => Promise<void>;
}

const TABS: { id: SettingsTab; label: string; icon: 'zap' | 'sparkles' | 'users' | 'target' }[] = [
  { id: 'realtime', label: 'Phiên dịch realtime', icon: 'zap' },
  { id: 'ai', label: 'Ghi chú AI', icon: 'sparkles' },
  { id: 'meeting', label: 'Cuộc họp & âm thanh', icon: 'users' },
  { id: 'analysis', label: 'Phân tích', icon: 'target' }
];

const ENDPOINT_OPTIONS: { value: EndpointMode; title: string; desc: string }[] = [
  { value: 'fast', title: 'Nhanh', desc: 'Chốt câu ~0,7 giây. Hợp với hội thoại nhanh, đổi lượt liên tục.' },
  { value: 'balanced', title: 'Cân bằng', desc: 'Chốt câu ~1,0 giây. Khuyến nghị cho họp trực tuyến.' },
  { value: 'accurate', title: 'Chính xác', desc: 'Chốt câu ~1,6 giây. Câu dài, ít bị chia nhỏ, phù hợp thuyết trình.' }
];

function hasKey(draftValue: string, cleared: boolean, stored: boolean): boolean {
  return Boolean(draftValue.trim()) || (!cleared && stored);
}

export function validateSettingsDraft(draft: SettingsDraft, settings: SettingsPublic): string | null {
  // --- Meeting languages ---
  const myLanguage = normalizeLanguageCode(draft.myLanguage);
  const counterpartLanguage = normalizeLanguageCode(draft.counterpartLanguage);
  if (!myLanguage || !counterpartLanguage) {
    return 'Ngôn ngữ của bạn và ngôn ngữ đối tác không hợp lệ. Chọn lại trong tab Cuộc họp & âm thanh.';
  }
  if (myLanguage === counterpartLanguage) {
    return 'Ngôn ngữ của bạn và ngôn ngữ đối tác phải khác nhau. Chọn lại trong tab Cuộc họp & âm thanh.';
  }
  if (draft.systemAudioSource === 'app' && !draft.systemAudioApp.trim()) {
    return 'Chưa chọn ứng dụng cần thu âm thanh Hệ thống. Chọn một ứng dụng đang mở hoặc quay lại "Toàn bộ hệ thống" trong tab Cuộc họp & âm thanh.';
  }

  // --- AI notes provider ---
  if (draft.aiProvider === 'copilot') {
    if (!draft.copilotModel.trim()) {
      return 'Chưa nhập model cho GitHub Copilot. Nhập "auto" hoặc chọn model trong danh sách.';
    }
  } else if (draft.aiProvider === 'openai') {
    if (!isHttpUrl(normalizeOpenAiBaseUrl(draft.openaiBaseUrl))) {
      return 'Base URL của OpenAI-compatible không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.';
    }
    if (!draft.openaiModel.trim()) {
      return 'Chưa nhập tên model cho OpenAI-compatible (có thể bấm "Lấy model" để chọn).';
    }
  } else {
    const base = normalizeAnthropicBaseUrl(draft.anthropicBaseUrl);
    if (!isHttpUrl(base)) {
      return 'Base URL của Anthropic-compatible không hợp lệ. Nhập URL http(s), ví dụ https://api.anthropic.com.';
    }
    if (!draft.anthropicModel.trim()) {
      return 'Chưa nhập tên model cho Anthropic-compatible.';
    }
  }

  // --- Realtime provider ---
  if (draft.realtimeProvider === 'openai-stt') {
    const base = normalizeOpenAiBaseUrl(draft.openaiSttBaseUrl);
    if (!isHttpUrl(base)) {
      return 'Base URL của OpenAI-compatible STT không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.';
    }
    if (!draft.openaiSttModel.trim()) {
      return 'Chưa nhập tên model STT (ví dụ gpt-live-transcribe).';
    }
    if (isOfficialOpenAiBaseUrl(base) && !hasKey(draft.openaiSttKey, draft.clearOpenaiStt, settings.hasOpenAiSttKey)) {
      return 'OpenAI Realtime chính thức cần khóa API. Nhập khóa OpenAI hoặc chuyển sang profile tương thích OpenAI.';
    }
  }
  if (draft.realtimeProvider === 'local') {
    if (draft.localRuntime === 'external' && !/^wss?:\/\//i.test(draft.localEngineUrl.trim())) {
      return 'URL engine local phải bắt đầu bằng ws:// hoặc wss://.';
    }
    const model = draft.localAsrBackend === 'qwen3-asr' ? draft.localQwenModel : draft.localFasterWhisperModel;
    if (!model.trim()) {
      return 'Chưa nhập tên model ASR local (preset hoặc HF repo / đường dẫn).';
    }
  }

  // --- Translator (only when ASR is not Soniox) ---
  if (draft.realtimeProvider !== 'soniox') {
    if (draft.translatorSource === 'local') {
      const base = normalizeOpenAiBaseUrl(draft.translatorLocalBaseUrl);
      if (!isHttpUrl(base)) {
        return 'Base URL của bộ dịch local không hợp lệ. Nhập URL http(s), thường kết thúc bằng /v1.';
      }
      if (!draft.translatorLocalModel.trim()) {
        return 'Chưa nhập tên model cho bộ dịch local.';
      }
    } else if (draft.translatorCloudProtocol === 'anthropic') {
      const base = normalizeAnthropicBaseUrl(draft.translatorCloudBaseUrl);
      if (!isHttpUrl(base)) {
        return 'Base URL của bộ dịch Anthropic-compatible không hợp lệ (không gồm /v1).';
      }
      if (!draft.translatorCloudModel.trim()) {
        return 'Chưa nhập tên model cho bộ dịch cloud.';
      }
      if (
        isOfficialAnthropicBaseUrl(base) &&
        !hasKey(draft.translatorCloudKey, draft.clearTranslatorCloud, settings.hasTranslatorCloudKey)
      ) {
        return 'Bộ dịch Claude chính thức cần khóa API. Nhập khóa hoặc chuyển sang endpoint tùy chỉnh.';
      }
    } else {
      const base = normalizeOpenAiBaseUrl(draft.translatorCloudBaseUrl);
      if (!isHttpUrl(base)) {
        return 'Base URL của bộ dịch cloud không hợp lệ. Nhập URL http(s), thường kết thúc bằng /v1.';
      }
      if (!draft.translatorCloudModel.trim()) {
        return 'Chưa nhập tên model cho bộ dịch cloud.';
      }
      if (
        isOfficialOpenAiBaseUrl(base) &&
        !hasKey(draft.translatorCloudKey, draft.clearTranslatorCloud, settings.hasTranslatorCloudKey)
      ) {
        return 'Bộ dịch OpenAI chính thức cần khóa API. Nhập khóa hoặc chuyển sang endpoint tùy chỉnh.';
      }
    }
  }
  return null;
}

export function normalizeDraftForSave(draft: SettingsDraft): SettingsDraft {
  return {
    ...draft,
    anthropicBaseUrl: normalizeAnthropicBaseUrl(draft.anthropicBaseUrl),
    anthropicModel: draft.anthropicModel.trim(),
    openaiBaseUrl: normalizeOpenAiBaseUrl(draft.openaiBaseUrl),
    openaiModel: draft.openaiModel.trim(),
    copilotModel: draft.copilotModel.trim() || 'auto',
    myLanguage: normalizeLanguageCode(draft.myLanguage) || 'vi',
    counterpartLanguage: normalizeLanguageCode(draft.counterpartLanguage) || 'en',
    openaiSttBaseUrl: normalizeOpenAiBaseUrl(draft.openaiSttBaseUrl),
    openaiSttModel: draft.openaiSttModel.trim(),
    localWslDistro: draft.localWslDistro.trim(),
    localEngineUrl: draft.localEngineUrl.trim(),
    localFasterWhisperModel: draft.localFasterWhisperModel.trim(),
    localQwenModel: draft.localQwenModel.trim(),
    translatorLocalBaseUrl: normalizeOpenAiBaseUrl(draft.translatorLocalBaseUrl),
    translatorLocalModel: draft.translatorLocalModel.trim(),
    translatorGgufRepo: draft.translatorGgufRepo.trim(),
    translatorGgufFile: draft.translatorGgufFile.trim(),
    translatorGgufUrl: draft.translatorGgufUrl.trim(),
    translatorGgufPath: draft.translatorGgufPath.trim(),
    translatorCloudBaseUrl:
      draft.translatorCloudProtocol === 'anthropic'
        ? normalizeAnthropicBaseUrl(draft.translatorCloudBaseUrl)
        : normalizeOpenAiBaseUrl(draft.translatorCloudBaseUrl),
    translatorCloudModel: draft.translatorCloudModel.trim(),
    systemAudioApp: draft.systemAudioApp.trim(),
    userName: draft.userName.trim(),
    userRole: draft.userRole.trim(),
    counterpartName: draft.counterpartName.trim()
  };
}

export function SettingsModal({
  settings,
  micDevices,
  onRefreshDevices,
  onClose,
  onSaved,
  notify,
  initialTab = 'realtime',
  sessionActive,
  localStatus,
  onRefreshLocal
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<SettingsDraft>(() => draftFromSettings(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdvancedHint, setShowAdvancedHint] = useState(false);
  const [audioApps, setAudioApps] = useState<SystemAudioApp[]>([]);

  const refreshAudioApps = useCallback(async () => {
    try {
      const res = await window.vnote.system.listAudioApps();
      if (res.ok) setAudioApps(res.data);
    } catch {
      // best-effort: the picker simply stays empty and the user can retry with "Làm mới"
    }
  }, []);

  useEffect(() => {
    if (tab === 'meeting' && draft.systemAudioSource === 'app') void refreshAudioApps();
  }, [tab, draft.systemAudioSource, refreshAudioApps]);

  const set = useCallback<SetDraftField>((key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);

  const setLanguagePreset = useCallback((preset: 'vi' | 'en' | 'both') => {
    setDraft((prev) => {
      if (preset === 'en') return { ...prev, noteLanguage: 'en', suggestionLanguage: 'en', sayThisLanguage: 'en' };
      if (preset === 'both') return { ...prev, noteLanguage: 'both', suggestionLanguage: 'both', sayThisLanguage: 'both' };
      // "Người Việt (dễ đọc)": Vietnamese notes/explanation, bilingual sayThis (EN + VI).
      return { ...prev, noteLanguage: 'vi', suggestionLanguage: 'vi', sayThisLanguage: 'both' };
    });
  }, []);

  useEffect(() => {
    onRefreshDevices();
    void onRefreshLocal();
  }, [onRefreshDevices, onRefreshLocal]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || saving) return;
      // Nested overlays (guide / uninstall confirm / model popover) close themselves first.
      if (document.querySelector('.guide-overlay, .confirm-overlay')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const deviceMissing = draft.micDeviceId && !micDevices.some((d) => d.deviceId === draft.micDeviceId);
  const intervals = Array.from(new Set([15, 20, 30, 45, 60, draft.analyzeIntervalSec])).sort((a, b) => a - b);

  const handleSave = async () => {
    if (saving) return;
    setError(null);
    const validation = validateSettingsDraft(draft, settings);
    if (validation) {
      setError(validation);
      // Jump to the tab most likely responsible for the error.
      if (
        validation.includes('Anthropic-compatible') ||
        validation.includes('OpenAI-compatible không') ||
        validation.includes('cho OpenAI-compatible') ||
        validation.includes('Anthropic chính thức') ||
        validation.includes('GitHub Copilot')
      ) {
        setTab('ai');
      } else if (validation.includes('Ngôn ngữ của bạn') || validation.includes('ứng dụng cần thu')) {
        setTab('meeting');
      } else {
        setTab('realtime');
      }
      return;
    }
    setSaving(true);
    const normalized = normalizeDraftForSave(draft);
    const patch: SettingsPatch = patchFromDraft(normalized);
    try {
      const res = await window.vnote.settings.save(patch);
      if (!res.ok) {
        setError(res.error);
        setSaving(false);
        return;
      }
      setDraft(draftFromSettings(res.data));
      onSaved(res.data);
      notify('Đã lưu cài đặt.', 'success');
      void onRefreshLocal();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được cài đặt.');
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="modal-head">
          <div>
            <h2 id="settings-title">Cài đặt</h2>
            <p>Phiên dịch realtime, ghi chú AI, ngữ cảnh cuộc họp và phân tích</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng cài đặt" disabled={saving}>
            <Icon name="x" size={18} />
          </button>
        </header>

        <nav className="settings-tabs" role="tablist" aria-label="Mục cài đặt">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`settings-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`settings-panel-${t.id}`}
              data-tab={t.id}
              className={`settings-tab ${tab === t.id ? 'is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              <Icon name={t.icon} size={14} />
              {t.label}
            </button>
          ))}
        </nav>

        <div
          className="modal-body settings-body"
          role="tabpanel"
          id={`settings-panel-${tab}`}
          aria-labelledby={`settings-tab-${tab}`}
          data-active-tab={tab}
        >
          {tab === 'realtime' && (
            <RealtimeSettings
              draft={draft}
              set={set}
              settings={settings}
              localStatus={localStatus}
              onRefreshLocal={onRefreshLocal}
              sessionActive={sessionActive}
              notify={notify}
            />
          )}

          {tab === 'ai' && <AiSettings draft={draft} set={set} settings={settings} />}

          {tab === 'meeting' && (
            <>
              {/* --- Meeting languages --- */}
              <section className="form-section" data-testid="language-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Icon name="globe" size={16} />
                  </span>
                  <div>
                    <h3>Ngôn ngữ cuộc họp</h3>
                    <p>
                      Mic của bạn được dịch sang ngôn ngữ đối tác; âm thanh đối tác (Hệ thống) được dịch sang ngôn ngữ của
                      bạn. Mặc định Việt ↔ Anh.
                    </p>
                  </div>
                </div>

                <div className="form-row two">
                  <div className="field">
                    <label htmlFor="my-language">Ngôn ngữ của bạn (Mic)</label>
                    <select
                      id="my-language"
                      className="select"
                      value={normalizeLanguageCode(draft.myLanguage) || 'vi'}
                      onChange={(e) => set('myLanguage', e.target.value)}
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {languageOptionLabel(lang)}
                        </option>
                      ))}
                    </select>
                    <span className="field-hint">Bạn nói ngôn ngữ này qua micro; câu của đối tác cũng được dịch sang ngôn ngữ này.</span>
                  </div>
                  <div className="field">
                    <label htmlFor="counterpart-language">Ngôn ngữ đối tác (Hệ thống)</label>
                    <select
                      id="counterpart-language"
                      className="select"
                      value={normalizeLanguageCode(draft.counterpartLanguage) || 'en'}
                      onChange={(e) => set('counterpartLanguage', e.target.value)}
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {languageOptionLabel(lang)}
                        </option>
                      ))}
                    </select>
                    <span className="field-hint">Ngôn ngữ đối tác nói trong cuộc họp; câu của bạn (Mic) được dịch sang ngôn ngữ này.</span>
                  </div>
                </div>

                {normalizeLanguageCode(draft.myLanguage) === normalizeLanguageCode(draft.counterpartLanguage) && (
                  <div className="inline-error is-flat" role="alert">
                    <Icon name="alert" size={14} />
                    <span>Ngôn ngữ của bạn và ngôn ngữ đối tác phải khác nhau.</span>
                  </div>
                )}

                <div className="model-list-note" data-testid="language-preview">
                  <Icon name="globe" size={13} />
                  <span>
                    Mic ({shortLang(draft.myLanguage)}) → {shortLang(draft.counterpartLanguage)} · Hệ thống (
                    {shortLang(draft.counterpartLanguage)}) → {shortLang(draft.myLanguage)}
                  </span>
                </div>

                <div className="field">
                  <label>Nhận diện ngôn ngữ ASR</label>
                  <div className="option-grid two" role="radiogroup" aria-label="Cách nhận diện ngôn ngữ ASR">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={draft.asrLanguageMode === 'fixed'}
                      data-language-mode="fixed"
                      className={`option-card ${draft.asrLanguageMode === 'fixed' ? 'is-selected' : ''}`}
                      onClick={() => set('asrLanguageMode', 'fixed')}
                    >
                      <span className="radio-dot" aria-hidden="true" />
                      <strong>Khóa theo ngôn ngữ đã chọn (khuyến nghị)</strong>
                      <span>
                        Ổn định, tránh nhận nhầm tiếng Trung thành tiếng Việt/Anh. Mic dùng ngôn ngữ của bạn, Hệ thống
                        dùng ngôn ngữ đối tác.
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={draft.asrLanguageMode === 'auto'}
                      data-language-mode="auto"
                      className={`option-card ${draft.asrLanguageMode === 'auto' ? 'is-selected' : ''}`}
                      onClick={() => set('asrLanguageMode', 'auto')}
                    >
                      <span className="radio-dot" aria-hidden="true" />
                      <strong>Tự động nhận diện</strong>
                      <span>
                        Cho họp nhiều thứ tiếng hoặc đổi ngôn ngữ liên tục; câu ngắn có thể bị nhận nhầm ngôn ngữ.
                      </span>
                    </button>
                  </div>
                  <span className="field-hint">
                    Đổi ngôn ngữ/ASR áp dụng từ lần Bắt đầu kế tiếp. Với tiếng Trung/Nhật/Hàn, Qwen3-ASR 1.7B hoặc
                    faster-whisper large-v3 nhận dạng tốt hơn large-v3-turbo.
                  </span>
                </div>
              </section>

              {/* --- System audio source --- */}
              <section className="form-section" data-testid="system-audio-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Icon name="monitor" size={16} />
                  </span>
                  <div>
                    <h3>Âm thanh Hệ thống</h3>
                    <p>
                      Mặc định thu toàn bộ âm thanh phát ra (loa/tai nghe). Có thể chỉ thu âm thanh của một ứng dụng, ví dụ
                      Chrome đang mở Google Meet hoặc Zoom/Teams.
                    </p>
                  </div>
                </div>

                <div className="field">
                  <label>Nguồn âm thanh Hệ thống</label>
                  <div className="option-grid two" role="radiogroup" aria-label="Nguồn âm thanh Hệ thống">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={draft.systemAudioSource === 'all'}
                      data-audio-source="all"
                      className={`option-card ${draft.systemAudioSource === 'all' ? 'is-selected' : ''}`}
                      onClick={() => set('systemAudioSource', 'all')}
                    >
                      <span className="radio-dot" aria-hidden="true" />
                      <strong>Toàn bộ hệ thống (mặc định)</strong>
                      <span>Thu mọi âm thanh phát ra từ máy: trình duyệt, Zoom, Teams, video… như hiện tại.</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={draft.systemAudioSource === 'app'}
                      data-audio-source="app"
                      className={`option-card ${draft.systemAudioSource === 'app' ? 'is-selected' : ''}`}
                      onClick={() => {
                        set('systemAudioSource', 'app');
                        void refreshAudioApps();
                      }}
                    >
                      <span className="radio-dot" aria-hidden="true" />
                      <strong>Chỉ một ứng dụng</strong>
                      <span>
                        Chỉ thu âm thanh của ứng dụng được chọn (Windows 10 2004+/11). Không lẫn tiếng thông báo hay ứng
                        dụng khác đang phát.
                      </span>
                    </button>
                  </div>
                </div>

                {draft.systemAudioSource === 'app' && (
                  <div className="field">
                    <label htmlFor="system-audio-app">Ứng dụng cần thu</label>
                    <div className="input-with-actions">
                      <select
                        id="system-audio-app"
                        className="select"
                        value={draft.systemAudioApp}
                        onChange={(e) => set('systemAudioApp', e.target.value)}
                      >
                        <option value="">— Chọn ứng dụng đang mở —</option>
                        {audioApps.map((app) => (
                          <option key={app.processName} value={app.processName}>
                            {app.processName} — {app.title}
                          </option>
                        ))}
                        {draft.systemAudioApp && !audioApps.some((a) => a.processName === draft.systemAudioApp) && (
                          <option value={draft.systemAudioApp}>{draft.systemAudioApp} (chưa thấy đang mở)</option>
                        )}
                      </select>
                      <button
                        type="button"
                        className="btn btn-small btn-secondary"
                        data-testid="refresh-audio-apps"
                        onClick={() => void refreshAudioApps()}
                      >
                        Làm mới
                      </button>
                    </div>
                    <span className="field-hint">
                      Danh sách gồm các ứng dụng đang có cửa sổ mở; bấm <strong>Làm mới</strong> sau khi mở ứng dụng. Ứng
                      dụng phải đang chạy khi bấm <strong>Bắt đầu</strong>. Chọn “Toàn bộ hệ thống” nếu không chắc.
                    </span>
                  </div>
                )}
              </section>

              {/* --- Meeting context --- */}
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Icon name="users" size={16} />
                  </span>
                  <div>
                    <h3>Ngữ cảnh cuộc họp</h3>
                    <p>Giúp nhận dạng đúng tên riêng và AI hiểu vai trò của từng bên.</p>
                  </div>
                </div>

                <div className="form-row three">
                  <div className="field">
                    <label htmlFor="user-name">Tên của bạn</label>
                    <input
                      id="user-name"
                      className="input"
                      value={draft.userName}
                      onChange={(e) => set('userName', e.target.value)}
                      placeholder="Ví dụ: An"
                      maxLength={80}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="user-role">Vai trò của bạn</label>
                    <input
                      id="user-role"
                      className="input"
                      value={draft.userRole}
                      onChange={(e) => set('userRole', e.target.value)}
                      placeholder="Ví dụ: Product Manager"
                      maxLength={120}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="counterpart-name">Đối tác / tổ chức</label>
                    <input
                      id="counterpart-name"
                      className="input"
                      value={draft.counterpartName}
                      onChange={(e) => set('counterpartName', e.target.value)}
                      placeholder="Ví dụ: Alex — Northwind"
                      maxLength={120}
                    />
                  </div>
                </div>

                <div className="form-row two">
                  <div className="field">
                    <label htmlFor="context-text">Chủ đề &amp; bối cảnh</label>
                    <textarea
                      id="context-text"
                      className="textarea"
                      rows={3}
                      value={draft.contextText}
                      onChange={(e) => set('contextText', e.target.value)}
                      placeholder="Ví dụ: Họp thống nhất tiến độ ra mắt tính năng thanh toán mới cho thị trường Việt Nam; các mốc quan trọng: báo cáo bảo mật, launch review, thí điểm."
                    />
                    <span className="field-hint">Gửi kèm cho nhà cung cấp STT và AI để tăng độ chính xác.</span>
                  </div>
                  <div className="field">
                    <label htmlFor="glossary-text">Thuật ngữ &amp; tên riêng</label>
                    <textarea
                      id="glossary-text"
                      className="textarea"
                      rows={3}
                      value={draft.glossaryText}
                      onChange={(e) => set('glossaryText', e.target.value)}
                      placeholder={'Mỗi dòng một thuật ngữ, ví dụ:\nNorthwind\ncheckout\nhoàn tiền VND\nlaunch review'}
                    />
                    <span className="field-hint">Phân tách bằng dòng mới, dấu phẩy hoặc chấm phẩy (tối đa 80 mục).</span>
                  </div>
                </div>
              </section>

              {/* --- Audio & latency --- */}
              <section className="form-section">
                <div className="form-section-head">
                  <span className="form-section-icon">
                    <Icon name="headphones" size={16} />
                  </span>
                  <div>
                    <h3>Âm thanh &amp; độ trễ</h3>
                    <p>Chọn nguồn âm thanh mặc định và cách ngắt câu khi nói.</p>
                  </div>
                </div>

                <div className="toggle-row">
                  <div className="toggle-item">
                    <div>
                      <strong>Micro của bạn</strong>
                      <span>Nghe giọng bạn nói trong phòng</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.captureMic}
                      className={`switch ${draft.captureMic ? 'is-on' : ''}`}
                      onClick={() => set('captureMic', !draft.captureMic)}
                      aria-label="Bật micro của bạn"
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                  <div className="toggle-item">
                    <div>
                      <strong>Âm thanh hệ thống</strong>
                      <span>Nghe đối tác trong Google Meet, Zoom, Teams…</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.captureSystem}
                      className={`switch ${draft.captureSystem ? 'is-on' : ''}`}
                      onClick={() => set('captureSystem', !draft.captureSystem)}
                      aria-label="Bật âm thanh hệ thống"
                    >
                      <span className="switch-thumb" />
                    </button>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="mic-device">Thiết bị đầu vào (micro)</label>
                  <div className="input-with-actions">
                    <select
                      id="mic-device"
                      className="select"
                      value={draft.micDeviceId}
                      onChange={(e) => set('micDeviceId', e.target.value)}
                    >
                      <option value="">Micro mặc định của Windows</option>
                      {micDevices.map((d, i) => (
                        <option key={d.deviceId || `dev-${i}`} value={d.deviceId}>
                          {d.label || `Micro ${i + 1}`}
                        </option>
                      ))}
                      {deviceMissing && <option value={draft.micDeviceId}>Thiết bị đã chọn (không còn kết nối)</option>}
                    </select>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={onRefreshDevices}
                      title="Làm mới danh sách thiết bị"
                      aria-label="Làm mới danh sách thiết bị"
                    >
                      <Icon name="refresh" size={16} />
                    </button>
                  </div>
                  <span className="field-hint">
                    Bật cả hai nguồn và đeo tai nghe để micro không thu lọt tiếng đối tác. Nếu tên thiết bị trống, hãy bắt đầu ghi âm một lần để cấp quyền micro.
                  </span>
                </div>

                <div className="field">
                  <label>Độ nhạy ngắt câu (endpoint)</label>
                  <div className="option-grid three" role="radiogroup" aria-label="Độ nhạy ngắt câu">
                    {ENDPOINT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={draft.endpointMode === opt.value}
                        className={`option-card ${draft.endpointMode === opt.value ? 'is-selected' : ''}`}
                        onClick={() => set('endpointMode', opt.value)}
                      >
                        <span className="radio-dot" aria-hidden="true" />
                        <strong>{opt.title}</strong>
                        <span>{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                  <span className="field-hint">
                    Áp dụng cho Soniox, OpenAI Realtime và engine local (ngắt câu theo khoảng lặng).
                  </span>
                </div>
              </section>
            </>
          )}

          {tab === 'analysis' && (
            <section className="form-section">
              <div className="form-section-head">
                <span className="form-section-icon">
                  <Icon name="sparkles" size={16} />
                </span>
                <div>
                  <h3>Phân tích &amp; ghi chú</h3>
                  <p>AI cập nhật ghi chú và gợi ý trong lúc họp; bạn vẫn có thể cập nhật thủ công bất cứ lúc nào.</p>
                </div>
              </div>

              <div className="form-row three">
                <div className="field field-switch">
                  <label>Tự động cập nhật</label>
                  <div className="switch-line">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.autoAnalyze}
                      className={`switch ${draft.autoAnalyze ? 'is-on' : ''}`}
                      onClick={() => set('autoAnalyze', !draft.autoAnalyze)}
                      aria-label="Tự động cập nhật ghi chú"
                    >
                      <span className="switch-thumb" />
                    </button>
                    <span>{draft.autoAnalyze ? 'Bật — tự phân tích khi có lượt mới' : 'Tắt — chỉ phân tích khi bạn bấm'}</span>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="analyze-interval">Chu kỳ phân tích</label>
                  <select
                    id="analyze-interval"
                    className="select"
                    value={draft.analyzeIntervalSec}
                    onChange={(e) => set('analyzeIntervalSec', Number(e.target.value))}
                  >
                    {intervals.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec} giây
                      </option>
                    ))}
                  </select>
                  <span className="field-hint">Cần ít nhất 2 lượt hội thoại mới mỗi lần tự cập nhật.</span>
                </div>
                <div className="field">
                  <label>Thiết lập nhanh ngôn ngữ</label>
                  <div className="lang-presets" data-testid="language-presets">
                    <button
                      type="button"
                      className="btn btn-small btn-secondary"
                      data-testid="lang-preset-vi"
                      onClick={() => setLanguagePreset('vi')}
                      title="Ghi chú & giải thích bằng tiếng Việt; câu Có thể nói gồm cả tiếng Anh và tiếng Việt"
                    >
                      Người Việt (dễ đọc)
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-secondary"
                      data-testid="lang-preset-en"
                      onClick={() => setLanguagePreset('en')}
                    >
                      Tất cả English
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-secondary"
                      data-testid="lang-preset-both"
                      onClick={() => setLanguagePreset('both')}
                    >
                      Tất cả song ngữ
                    </button>
                  </div>
                  <span className="field-hint">
                    “Người Việt (dễ đọc)”: ghi chú và giải thích bằng tiếng Việt, câu “Có thể nói” có cả bản tiếng Anh + tiếng Việt.
                  </span>
                </div>
              </div>
              <div className="form-row three" data-testid="output-languages">
                <div className="field">
                  <label htmlFor="note-language">Ngôn ngữ ghi chú cuộc họp</label>
                  <select
                    id="note-language"
                    className="select"
                    value={draft.noteLanguage}
                    onChange={(e) => set('noteLanguage', e.target.value as 'vi' | 'en' | 'both')}
                  >
                    <option value="en">English</option>
                    <option value="vi">Tiếng Việt</option>
                    <option value="both">Song ngữ (English + Tiếng Việt)</option>
                  </select>
                  <span className="field-hint">Tóm tắt, Điểm chính, Quyết định, Việc cần làm, Câu hỏi mở.</span>
                </div>
                <div className="field">
                  <label htmlFor="suggestion-language">Ngôn ngữ giải thích gợi ý</label>
                  <select
                    id="suggestion-language"
                    className="select"
                    value={draft.suggestionLanguage}
                    onChange={(e) => set('suggestionLanguage', e.target.value as 'vi' | 'en' | 'both')}
                  >
                    <option value="en">English</option>
                    <option value="vi">Tiếng Việt</option>
                    <option value="both">Song ngữ (English + Tiếng Việt)</option>
                  </select>
                  <span className="field-hint">Tiêu đề và phần giải thích trong thẻ Gợi ý AI.</span>
                </div>
                <div className="field">
                  <label htmlFor="say-this-language">Ngôn ngữ câu “Có thể nói”</label>
                  <select
                    id="say-this-language"
                    className="select"
                    value={draft.sayThisLanguage}
                    onChange={(e) => set('sayThisLanguage', e.target.value as 'vi' | 'en' | 'both')}
                  >
                    <option value="en">English</option>
                    <option value="vi">Tiếng Việt</option>
                    <option value="both">Song ngữ (English + Tiếng Việt)</option>
                  </select>
                  <span className="field-hint">
                    Chọn Song ngữ để vừa hiểu bằng tiếng Việt vừa có câu tiếng Anh để nói với đối tác.
                  </span>
                </div>
              </div>
              <p className="field-hint" data-testid="language-apply-hint">
                Ngôn ngữ mới áp dụng từ lần phân tích kế tiếp — bấm <strong>Gợi ý ngay</strong> (hoặc nút làm mới ở cột Ghi chú) để tạo lại ghi chú/gợi ý ngay lập tức.
              </p>
              <button type="button" className="link-btn" onClick={() => setShowAdvancedHint((v) => !v)}>
                {showAdvancedHint ? 'Ẩn ghi chú' : 'Về cấu hình AI cho ghi chú'}
              </button>
              {showAdvancedHint && (
                <p className="field-hint">
                  Kết nối AI (Anthropic-compatible hoặc OpenAI-compatible) nằm ở tab <strong>Ghi chú AI</strong>. Nếu
                  chọn ghi chú tự động, model nên hỗ trợ JSON tốt và có độ trễ thấp.
                </p>
              )}
            </section>
          )}

          {error && (
            <div className="inline-error" role="alert" data-testid="settings-error">
              <Icon name="alert" size={15} />
              <span>{error}</span>
            </div>
          )}
        </div>

        <footer className="modal-foot">
          <span className="foot-note">Cấu hình phiên dịch, khóa và tùy chọn âm thanh áp dụng từ cuộc họp tiếp theo.</span>
          <div className="foot-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleSave()} disabled={saving}>
              {saving ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="check" size={16} />}
              {saving ? 'Đang lưu…' : 'Lưu cài đặt'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
