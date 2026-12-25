import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '@shared/aiProvider';
import { normalizeLanguageCode } from '@shared/languages';
import { buildLocalGuide, type GuideEngine, type LocalGuide } from '@shared/localGuide';
import {
  FASTER_WHISPER_PRESETS,
  LLAMA_SERVER_ALIAS,
  QWEN_ASR_PRESETS,
  TRANSLATOR_GGUF_PRESETS,
  TRANSLATOR_LOCAL_PRESETS,
  describeGgufSpec,
  estimateAsrVramMb,
  estimateTranslatorVramMb,
  inferTranslatorPromptProfile,
  presetsForBackend
} from '@shared/localModels';
import { isOfficialOpenAiBaseUrl } from '@shared/realtimeConfig';
import type {
  LocalAsrBackend,
  LocalEnvironmentStatus,
  LocalInstallRequest,
  LocalModelSpec,
  LocalRuntime,
  LocalUninstallRequest,
  OpenAiSttProfile,
  RealtimeTestRequest,
  RealtimeTestResult,
  SettingsPublic,
  SonioxRegion,
  TranslatorGgufSource,
  TranslatorPromptProfile,
  TranslatorProtocol,
  TranslatorSource
} from '@shared/types';
import type { Notify } from '../../hooks/useAudioSession';
import {
  OPENAI_STT_MODELS,
  OPENAI_STT_PRESETS,
  TRANSLATOR_LOCAL_ENGINES,
  translatorCloudPresets
} from '../../lib/aiPresets';
import { Icon } from '../Icon';
import { LocalGuidePanel } from '../LocalGuidePanel';
import { ModelPicker } from '../ModelPicker';
import type { SetDraftField, SettingsDraft } from './draft';
import { baseUrlPort, detectLocalTranslatorEngine, isManagedLlamaBaseUrl } from './engine';
import { KeyStatusChip, TestLine, formatGb } from './parts';

interface RealtimeSettingsProps {
  draft: SettingsDraft;
  set: SetDraftField;
  settings: SettingsPublic;
  localStatus: LocalEnvironmentStatus | null;
  onRefreshLocal: () => Promise<void>;
  sessionActive: boolean;
  notify: Notify;
}

const REGION_OPTIONS: { value: SonioxRegion; label: string }[] = [
  { value: 'us', label: 'Hoa Kỳ (mặc định)' },
  { value: 'eu', label: 'Châu Âu' },
  { value: 'jp', label: 'Nhật Bản' },
  { value: 'in', label: 'Ấn Độ' }
];

const RUNTIME_OPTIONS: { value: LocalRuntime; title: string; desc: string }[] = [
  { value: 'windows', title: 'Cài trực tiếp Windows', desc: 'VNote tạo venv Python 3.12 + CUDA trong thư mục quản lý, không cần admin.' },
  { value: 'wsl', title: 'Qua WSL2', desc: 'Cài engine vào distro Linux đã có (khuyên cho Qwen3-ASR + vLLM streaming).' },
  { value: 'external', title: 'Engine có sẵn', desc: 'Kết nối tới sidecar/engine bạn tự chạy qua URL WebSocket.' }
];

const BACKEND_OPTIONS: { value: LocalAsrBackend; title: string; desc: string }[] = [
  { value: 'faster-whisper', title: 'faster-whisper', desc: 'CTranslate2 — ổn định, chạy native Windows + CUDA; nhận bất kỳ repo CT2 nào.' },
  { value: 'qwen3-asr', title: 'Qwen3-ASR', desc: 'Chính xác tiếng Việt cao; streaming thật khi dùng vLLM trong WSL.' }
];

interface UninstallTarget {
  key: string;
  runtime: 'windows' | 'wsl';
  distro?: string;
  label: string;
  asr: boolean;
  translator: boolean;
}

interface ActiveTask {
  taskId: string;
  kind: 'install' | 'uninstall' | 'ollama';
  title: string;
}

interface ConfirmState {
  component: 'asr' | 'translator' | 'all';
  targetKey: string;
  purgeModels: boolean;
}

function UninstallDialog({
  targets,
  initial,
  onCancel,
  onConfirm
}: {
  targets: UninstallTarget[];
  initial: ConfirmState;
  onCancel: () => void;
  onConfirm: (component: 'asr' | 'translator' | 'all', target: UninstallTarget, purgeModels: boolean) => void;
}) {
  const [targetKey, setTargetKey] = useState(initial.targetKey);
  const target = targets.find((t) => t.key === targetKey) ?? targets[0];
  const allowed: ('asr' | 'translator' | 'all')[] = [];
  if (target.asr) allowed.push('asr');
  if (target.translator) allowed.push('translator');
  allowed.push('all');
  const [component, setComponent] = useState<'asr' | 'translator' | 'all'>(
    allowed.includes(initial.component) ? initial.component : allowed[0]
  );
  const [purgeModels, setPurgeModels] = useState(initial.purgeModels);

  useEffect(() => {
    if (!allowed.includes(component)) setComponent(allowed[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="modal-overlay confirm-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="uninstall-title">
        <header className="modal-head">
          <div>
            <h2 id="uninstall-title">Gỡ cài đặt engine local</h2>
            <p>Chỉ xóa các thư mục do VNote quản lý theo manifest. Không đụng tới Ollama, LM Studio hay Python hệ thống.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Đóng xác nhận gỡ cài đặt">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="modal-body">
          <div className="field">
            <label htmlFor="uninstall-target">Nền tảng đã cài</label>
            <select id="uninstall-target" className="select" value={targetKey} onChange={(e) => setTargetKey(e.target.value)}>
              {targets.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                  {t.asr ? ' · ASR' : ''}
                  {t.translator ? ' · llama.cpp' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="uninstall-component">Phạm vi gỡ</label>
            <select
              id="uninstall-component"
              className="select"
              value={component}
              onChange={(e) => setComponent(e.target.value as 'asr' | 'translator' | 'all')}
            >
              {target.asr && <option value="asr">Chỉ engine ASR (venv, engine-src, model)</option>}
              {target.translator && <option value="translator">Chỉ bộ dịch llama.cpp + GGUF</option>}
              <option value="all">Toàn bộ engine local của VNote (ASR + bộ dịch)</option>
            </select>
          </div>
          <label className="check-line">
            <input
              type="checkbox"
              data-testid="uninstall-purge"
              checked={purgeModels}
              onChange={(e) => setPurgeModels(e.target.checked)}
            />
            <span>Xóa cả model đã tải (giải phóng dung lượng; lần cài sau sẽ tải lại)</span>
          </label>
          <p className="field-hint">
            {target.runtime === 'wsl'
              ? `Sẽ dừng tiến trình VNote đang chạy và gỡ trong WSL distro “${target.distro}” bằng uninstall-wsl.sh.`
              : 'Sẽ dừng tiến trình VNote đang chạy và xóa các thư mục con trong %APPDATA%\\VNote\\local-engine.'}
          </p>
        </div>
        <footer className="modal-foot">
          <span className="foot-note">Hành động này không thể hoàn tác.</span>
          <div className="foot-actions">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Hủy
            </button>
            <button
              type="button"
              className="btn btn-danger"
              data-testid="uninstall-confirm-btn"
              onClick={() => onConfirm(component, target, purgeModels)}
            >
              <Icon name="trash" size={15} />
              Gỡ cài đặt
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function InstallLog({
  activeTask,
  running,
  result,
  lines,
  onCancel
}: {
  activeTask: ActiveTask | null;
  running: boolean;
  result: { ok: boolean; message?: string } | null;
  lines: string[];
  onCancel: () => void;
}) {
  if (!activeTask && lines.length === 0) return null;
  return (
    <section className="form-section install-section" data-testid="install-section">
      <div className="form-section-head">
        <span className="form-section-icon">
          <Icon name="download" size={16} />
        </span>
        <div>
          <h3>Tiến trình cài đặt / gỡ cài đặt</h3>
          <p>{activeTask?.title ?? 'Log tác vụ local'}</p>
        </div>
      </div>
      <div className="install-log-head">
        <span className={`install-state ${running ? 'is-running' : result?.ok === false ? 'is-err' : 'is-ok'}`}>
          {running ? (
            <>
              <span className="spinner spinner-sm" aria-hidden="true" /> Đang chạy…
            </>
          ) : result?.ok === false ? (
            <>
              <Icon name="alert" size={13} /> Thất bại
            </>
          ) : (
            <>
              <Icon name="checkCircle" size={13} /> Hoàn tất
            </>
          )}
        </span>
        {running && (
          <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>
            Hủy tác vụ
          </button>
        )}
      </div>
      {result?.ok === false && result.message && (
        <div className="inline-error is-flat" role="alert">
          <Icon name="alert" size={14} />
          <span>{result.message}</span>
        </div>
      )}
      <pre className="install-log" data-testid="install-log">
        {lines.length > 0 ? lines.join('\n') : 'Đang chờ log…'}
      </pre>
    </section>
  );
}

export function RealtimeSettings({
  draft,
  set,
  settings,
  localStatus,
  onRefreshLocal,
  sessionActive,
  notify
}: RealtimeSettingsProps) {
  const [showSoniox, setShowSoniox] = useState(false);
  const [showSttKey, setShowSttKey] = useState(false);
  const [showCloudKey, setShowCloudKey] = useState(false);

  const [sttModels, setSttModels] = useState<string[]>([]);
  const [sttModelsLoading, setSttModelsLoading] = useState(false);
  const [sttModelsOpen, setSttModelsOpen] = useState(0);
  const [sttModelsMessage, setSttModelsMessage] = useState<string | null>(null);
  const [sttModelsError, setSttModelsError] = useState<string | null>(null);

  const [localModels, setLocalModels] = useState<string[]>([]);
  const [localModelsLoading, setLocalModelsLoading] = useState(false);
  const [localModelsOpen, setLocalModelsOpen] = useState(0);
  const [localModelsMessage, setLocalModelsMessage] = useState<string | null>(null);
  const [localModelsError, setLocalModelsError] = useState<string | null>(null);

  const [cloudModels, setCloudModels] = useState<string[]>([]);
  const [cloudModelsLoading, setCloudModelsLoading] = useState(false);
  const [cloudModelsOpen, setCloudModelsOpen] = useState(0);
  const [cloudModelsMessage, setCloudModelsMessage] = useState<string | null>(null);
  const [cloudModelsError, setCloudModelsError] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<RealtimeTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [activeTask, setActiveTask] = useState<ActiveTask | null>(null);
  const [taskRunning, setTaskRunning] = useState(false);
  const [taskResult, setTaskResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);

  const [guide, setGuide] = useState<LocalGuide | null>(null);
  const [guideDistro, setGuideDistro] = useState<string | undefined>(undefined);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  // --- derived values ---
  const normalizedSttBase = normalizeOpenAiBaseUrl(draft.openaiSttBaseUrl);
  const sttOfficial = isOfficialOpenAiBaseUrl(normalizedSttBase);
  const normalizedLocalBase = normalizeOpenAiBaseUrl(draft.translatorLocalBaseUrl);
  const managedLlama = isManagedLlamaBaseUrl(normalizedLocalBase);
  const translatorEngine: GuideEngine = detectLocalTranslatorEngine(draft.translatorLocalBaseUrl);
  const translatorEnginePreset = TRANSLATOR_LOCAL_ENGINES.find((e) => e.id === translatorEngine);
  const normalizedCloudBase =
    draft.translatorCloudProtocol === 'anthropic'
      ? normalizeAnthropicBaseUrl(draft.translatorCloudBaseUrl)
      : normalizeOpenAiBaseUrl(draft.translatorCloudBaseUrl);
  const cloudProtocol = draft.translatorCloudProtocol;

  const asrModel = draft.localAsrBackend === 'qwen3-asr' ? draft.localQwenModel : draft.localFasterWhisperModel;
  const asrPresets = presetsForBackend(draft.localAsrBackend);
  const activeAsrPreset = asrPresets.find((p) => p.model === asrModel.trim());
  const allAsrPresetModels = [...FASTER_WHISPER_PRESETS, ...QWEN_ASR_PRESETS].map((p) => p.model);

  const distros = localStatus?.wslDistros ?? [];
  const distroSelected = draft.localWslDistro && distros.some((d) => d.name === draft.localWslDistro);
  const wslReady = distros.length > 0 && Boolean(distroSelected);

  const windowsAsrInstalled = localStatus?.windows.asr.installed ?? false;
  const wslAsrInstalled = localStatus?.wsl[draft.localWslDistro]?.asr.installed ?? false;
  const windowsTranslatorInstalled = localStatus?.windows.translator.installed ?? false;
  const wslTranslatorInstalled = localStatus?.wsl[draft.localWslDistro]?.translator.installed ?? false;
  const anyAsrInstalled = windowsAsrInstalled || wslAsrInstalled;
  const anyManagedTranslatorInstalled = windowsTranslatorInstalled || wslTranslatorInstalled;
  const windowsSpeakersInstalled = localStatus?.windows.speakers?.installed ?? false;
  const wslSpeakersInstalled = localStatus?.wsl[draft.localWslDistro]?.speakers?.installed ?? false;
  const speakersInstalled = draft.localRuntime === 'windows' ? windowsSpeakersInstalled : wslSpeakersInstalled;
  const speakerRuntimeReady =
    draft.localRuntime === 'windows' ? windowsAsrInstalled : draft.localRuntime === 'wsl' ? wslAsrInstalled && wslReady : false;

  const effectiveQwenRuntime =
    draft.localRuntime === 'wsl' || draft.localRuntime === 'external' ? draft.localQwenRuntime : 'transformers';

  const sttModelOptions = useMemo(() => {
    const merged = [...sttModels];
    for (const m of OPENAI_STT_MODELS) if (!merged.includes(m.model)) merged.push(m.model);
    return merged;
  }, [sttModels]);
  const sttDeprecated = draft.openaiSttModel.trim() === 'gpt-4o-transcribe';

  const localModelOptions = useMemo(() => {
    const presets = TRANSLATOR_LOCAL_PRESETS.map((p) => p.model);
    return Array.from(new Set([...localModels, ...presets]));
  }, [localModels]);

  const cloudPresets = translatorCloudPresets(cloudProtocol);
  const activeCloudPreset = cloudPresets.find((p) => normalizeBaseForProtocol(p.baseUrl, cloudProtocol) === normalizedCloudBase);

  const translatorPromptEffective =
    draft.translatorPrompt === 'auto'
      ? inferTranslatorPromptProfile(draft.translatorSource === 'local' ? draft.translatorLocalModel : draft.translatorCloudModel)
      : draft.translatorPrompt;

  const uninstallTargets = useMemo<UninstallTarget[]>(() => {
    const out: UninstallTarget[] = [];
    const w = localStatus?.windows;
    if (w && (w.asr.installed || w.translator.installed)) {
      out.push({
        key: 'windows',
        runtime: 'windows',
        label: 'Windows',
        asr: w.asr.installed,
        translator: w.translator.installed
      });
    }
    if (localStatus) {
      for (const [distro, entry] of Object.entries(localStatus.wsl)) {
        if (entry.asr.installed || entry.translator.installed) {
          out.push({
            key: `wsl:${distro}`,
            runtime: 'wsl',
            distro,
            label: `WSL · ${distro}`,
            asr: entry.asr.installed,
            translator: entry.translator.installed
          });
        }
      }
    }
    return out;
  }, [localStatus]);

  // Auto-select an existing WSL distro when WSL runtime is active.
  useEffect(() => {
    if (draft.localRuntime !== 'wsl') return;
    if (distros.length === 0) return;
    if (distros.some((d) => d.name === draft.localWslDistro)) return;
    set('localWslDistro', distros.find((d) => d.isDefault)?.name ?? distros[0].name);
  }, [draft.localRuntime, draft.localWslDistro, distros, set]);

  // --- task progress ---
  useEffect(() => {
    if (!activeTask) return;
    const off = window.vnote.local.onProgress((ev) => {
      if (ev.taskId !== activeTask.taskId) return;
      if (ev.line) {
        setLogLines((prev) => {
          const next = [...prev, ev.line];
          return next.length > 400 ? next.slice(next.length - 400) : next;
        });
      }
      if (ev.done) {
        setTaskRunning(false);
        const ok = ev.ok !== false;
        setTaskResult({ ok, message: ok ? undefined : ev.error || 'Tác vụ thất bại.' });
        if (ok) notify(`${activeTask.title}: hoàn tất.`, 'success');
        else notify(`${activeTask.title}: ${ev.error || 'thất bại.'}`, 'error');
        void onRefreshLocal();
      }
    });
    return off;
  }, [activeTask, notify, onRefreshLocal]);

  const beginTask = useCallback((taskId: string, kind: ActiveTask['kind'], title: string) => {
    setActiveTask({ taskId, kind, title });
    setLogLines([]);
    setTaskRunning(true);
    setTaskResult(null);
  }, []);

  const cancelTask = useCallback(async () => {
    if (!activeTask) return;
    try {
      await window.vnote.local.cancel(activeTask.taskId);
    } catch {
      // ignore
    }
  }, [activeTask]);

  const startInstall = useCallback(
    async (component: 'asr' | 'translator' | 'speakers', runtime: 'windows' | 'wsl') => {
      let modelSpec: LocalModelSpec | undefined;
      if (component === 'asr') {
        modelSpec = {
          kind: draft.localAsrBackend,
          model: (draft.localAsrBackend === 'qwen3-asr' ? draft.localQwenModel : draft.localFasterWhisperModel).trim()
        };
      } else if (component === 'translator') {
        modelSpec = {
          kind: 'llama-gguf',
          model: LLAMA_SERVER_ALIAS,
          ggufSource: draft.translatorGgufSource,
          ggufRepo: draft.translatorGgufRepo.trim(),
          ggufFile: draft.translatorGgufFile.trim(),
          ggufUrl: draft.translatorGgufUrl.trim(),
          ggufPath: draft.translatorGgufPath.trim()
        };
      }
      const req: LocalInstallRequest = {
        component,
        runtime,
        distro: runtime === 'wsl' ? draft.localWslDistro : undefined,
        backend: component === 'asr' ? draft.localAsrBackend : undefined,
        modelSpec,
        downloadModel: component !== 'speakers'
      };
      try {
        const res = await window.vnote.local.install(req);
        if (!res.ok) {
          notify(res.error, 'error');
          return;
        }
        const where = runtime === 'wsl' ? `WSL ${draft.localWslDistro}` : 'Windows';
        const title =
          component === 'asr'
            ? `Cài ASR (${where})`
            : component === 'translator'
              ? `Cài llama.cpp + GGUF (${where})`
              : `Tải model phân biệt người nói (${where})`;
        beginTask(res.data.taskId, 'install', title);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Không bắt đầu được cài đặt.', 'error');
      }
    },
    [beginTask, draft, notify]
  );

  const startOllamaPull = useCallback(async () => {
    const model = draft.translatorLocalModel.trim();
    if (!model) {
      notify('Nhập tên model Ollama trước khi tải.', 'error');
      return;
    }
    try {
      const res = await window.vnote.local.ollamaPull(model);
      if (!res.ok) {
        notify(res.error, 'error');
        return;
      }
      beginTask(res.data.taskId, 'ollama', `Tải model Ollama ${model}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không bắt đầu được tải model Ollama.', 'error');
    }
  }, [beginTask, draft.translatorLocalModel, notify]);

  const openUninstall = useCallback(
    (component: 'asr' | 'translator') => {
      if (sessionActive) {
        notify('Không thể gỡ cài đặt khi phiên dịch đang chạy.', 'error');
        return;
      }
      if (uninstallTargets.length === 0) {
        notify('Chưa có engine local nào do VNote cài để gỡ.', 'info');
        return;
      }
      const preferred =
        draft.localRuntime === 'wsl'
          ? uninstallTargets.find((t) => t.runtime === 'wsl' && t.distro === draft.localWslDistro && t[component])
          : undefined;
      const fallback = uninstallTargets.find((t) => t[component]) ?? uninstallTargets[0];
      setConfirm({ component, targetKey: (preferred ?? fallback).key, purgeModels: true });
    },
    [draft.localRuntime, draft.localWslDistro, notify, sessionActive, uninstallTargets]
  );

  const doUninstall = useCallback(
    async (component: 'asr' | 'translator' | 'all', target: UninstallTarget, purgeModels: boolean) => {
      const req: LocalUninstallRequest = {
        component,
        runtime: target.runtime,
        distro: target.runtime === 'wsl' ? target.distro : undefined,
        backend: component === 'asr' || component === 'all' ? draft.localAsrBackend : undefined,
        purgeModels
      };
      try {
        const res = await window.vnote.local.uninstall(req);
        if (!res.ok) {
          notify(res.error, 'error');
          return;
        }
        setConfirm(null);
        beginTask(res.data.taskId, 'uninstall', `Gỡ cài đặt (${target.label})`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Không bắt đầu được gỡ cài đặt.', 'error');
      }
    },
    [beginTask, draft.localAsrBackend, notify]
  );

  const openGuide = useCallback(
    (engine: GuideEngine, model: string) => {
      setGuideDistro(draft.localWslDistro || undefined);
      setGuide(
        buildLocalGuide({
          engine,
          model,
          distro: draft.localWslDistro || undefined,
          ggufSource: draft.translatorGgufSource,
          ggufRepo: draft.translatorGgufRepo,
          ggufFile: draft.translatorGgufFile,
          ggufUrl: draft.translatorGgufUrl,
          ggufPath: draft.translatorGgufPath
        })
      );
    },
    [
      draft.localWslDistro,
      draft.translatorGgufFile,
      draft.translatorGgufPath,
      draft.translatorGgufRepo,
      draft.translatorGgufSource,
      draft.translatorGgufUrl
    ]
  );

  // --- model list fetchers ---
  const resetSttModels = () => {
    setSttModels([]);
    setSttModelsMessage(null);
    setSttModelsError(null);
  };

  const fetchSttModels = async () => {
    setSttModelsLoading(true);
    resetSttModels();
    try {
      const res = await window.vnote.ai.listModels({
        provider: 'openai',
        baseUrl: normalizedSttBase,
        apiKey: draft.openaiSttKey.trim() || undefined
      });
      if (!res.ok) {
        setSttModelsError(res.error);
        return;
      }
      setSttModels(res.data);
      if (res.data.length > 0) setSttModelsOpen((v) => v + 1);
      setSttModelsMessage(
        res.data.length > 0
          ? `Đã tải ${res.data.length} model STT. Chọn trong danh sách hoặc nhập tay.`
          : 'Endpoint không trả về model nào. Hãy nhập tên model thủ công.'
      );
    } catch (err) {
      setSttModelsError(err instanceof Error ? err.message : 'Không lấy được danh sách model STT.');
    } finally {
      setSttModelsLoading(false);
    }
  };

  const resetLocalModels = () => {
    setLocalModels([]);
    setLocalModelsMessage(null);
    setLocalModelsError(null);
  };

  const fetchLocalModels = async () => {
    setLocalModelsLoading(true);
    resetLocalModels();
    try {
      const res = await window.vnote.ai.translatorModels({ source: 'local', baseUrl: normalizedLocalBase });
      if (!res.ok) {
        setLocalModelsError(res.error);
        return;
      }
      setLocalModels(res.data);
      if (res.data.length > 0) setLocalModelsOpen((v) => v + 1);
      setLocalModelsMessage(
        res.data.length > 0
          ? `Đã tải ${res.data.length} model từ server local. Chọn trong danh sách hoặc nhập tay.`
          : 'Server không trả về model nào. Hãy nhập tên model thủ công.'
      );
    } catch (err) {
      setLocalModelsError(err instanceof Error ? err.message : 'Không lấy được danh sách model.');
    } finally {
      setLocalModelsLoading(false);
    }
  };

  const resetCloudModels = () => {
    setCloudModels([]);
    setCloudModelsMessage(null);
    setCloudModelsError(null);
  };

  const fetchCloudModels = async () => {
    setCloudModelsLoading(true);
    resetCloudModels();
    try {
      const req: {
        source: 'cloud';
        protocol: TranslatorProtocol;
        baseUrl: string;
        apiKey?: string;
      } = {
        source: 'cloud',
        protocol: cloudProtocol,
        baseUrl: normalizedCloudBase,
        apiKey: draft.translatorCloudKey.trim() || undefined
      };
      const res = await window.vnote.ai.translatorModels(req);
      if (!res.ok) {
        setCloudModelsError(res.error);
        return;
      }
      setCloudModels(res.data);
      if (res.data.length > 0) setCloudModelsOpen((v) => v + 1);
      setCloudModelsMessage(
        res.data.length > 0
          ? `Đã tải ${res.data.length} model. Chọn trong danh sách hoặc nhập tay.`
          : 'Endpoint không trả về model nào. Hãy nhập tên model thủ công.'
      );
    } catch (err) {
      setCloudModelsError(err instanceof Error ? err.message : 'Không lấy được danh sách model.');
    } finally {
      setCloudModelsLoading(false);
    }
  };

  // --- connection test ---
  const runTest = async () => {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      const req: RealtimeTestRequest = {
        realtimeProvider: draft.realtimeProvider,
        sonioxApiKey: draft.sonioxKey.trim() || undefined,
        region: draft.sonioxRegion,
        openaiSttProfile: draft.openaiSttProfile,
        openaiSttBaseUrl: normalizedSttBase,
        openaiSttModel: draft.openaiSttModel.trim(),
        openaiSttApiKey: draft.openaiSttKey.trim() || undefined,
        localRuntime: draft.localRuntime,
        localWslDistro: draft.localWslDistro,
        localEngineUrl: draft.localEngineUrl.trim(),
        localAsrBackend: draft.localAsrBackend,
        localFasterWhisperModel: draft.localFasterWhisperModel.trim(),
        localQwenModel: draft.localQwenModel.trim(),
        localAsrDevice: draft.localAsrDevice,
        translatorSource: draft.translatorSource,
        translatorPrompt: draft.translatorPrompt,
        translatorLocalBaseUrl: normalizedLocalBase,
        translatorLocalModel: draft.translatorLocalModel.trim(),
        translatorCloudProtocol: cloudProtocol,
        translatorCloudBaseUrl: normalizedCloudBase,
        translatorCloudModel: draft.translatorCloudModel.trim(),
        translatorCloudApiKey: draft.translatorCloudKey.trim() || undefined
      };
      const res = await window.vnote.realtime.test(req);
      if (res.ok) setTest(res.data);
      else setTestError(res.error);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Không kiểm tra được kết nối.');
    } finally {
      setTesting(false);
    }
  };

  // --- provider switches ---
  const selectProvider = (next: typeof draft.realtimeProvider) => {
    if (next === draft.realtimeProvider) return;
    set('realtimeProvider', next);
    setTest(null);
    setTestError(null);
  };

  const applySttPreset = (preset: (typeof OPENAI_STT_PRESETS)[number]) => {
    set('openaiSttProfile', preset.profile);
    set('openaiSttBaseUrl', preset.baseUrl);
    set('openaiSttModel', preset.model);
    resetSttModels();
    setTest(null);
  };

  const selectCloudProtocol = (next: TranslatorProtocol) => {
    if (next === cloudProtocol) return;
    const oldPresets = translatorCloudPresets(cloudProtocol);
    const wasPreset = oldPresets.some((p) => normalizeBaseForProtocol(p.baseUrl, cloudProtocol) === normalizedCloudBase);
    set('translatorCloudProtocol', next);
    if (wasPreset) {
      const first = translatorCloudPresets(next)[0];
      set('translatorCloudBaseUrl', first.baseUrl);
      set('translatorCloudModel', first.modelHint);
    }
    resetCloudModels();
    setTest(null);
  };

  const applyCloudPreset = (preset: (typeof cloudPresets)[number]) => {
    set('translatorCloudBaseUrl', preset.baseUrl);
    if (preset.setModel && preset.modelHint) set('translatorCloudModel', preset.modelHint);
    resetCloudModels();
    setTest(null);
  };

  const selectTranslatorSource = (next: TranslatorSource) => {
    if (next === draft.translatorSource) return;
    set('translatorSource', next);
    setTest(null);
  };

  const setGgufPreset = (preset: (typeof TRANSLATOR_GGUF_PRESETS)[number]) => {
    set('translatorGgufSource', 'preset');
    set('translatorGgufRepo', preset.repo);
    set('translatorGgufFile', preset.file);
  };

  const activeGgufPreset = TRANSLATOR_GGUF_PRESETS.find(
    (p) => draft.translatorGgufRepo === p.repo && draft.translatorGgufFile === p.file
  );

  // --- VRAM estimate ---
  const isLocalAsr = draft.realtimeProvider === 'local';
  const vramAsrModel = draft.localAsrBackend === 'qwen3-asr' ? draft.localQwenModel : draft.localFasterWhisperModel;
  const vramTranslatorModel = managedLlama
    ? /27b/i.test(`${draft.translatorGgufFile} ${draft.translatorGgufRepo}`)
      ? 'translategemma:27b'
      : /12b/i.test(`${draft.translatorGgufFile} ${draft.translatorGgufRepo}`)
        ? 'translategemma:12b'
        : /4b/i.test(`${draft.translatorGgufFile} ${draft.translatorGgufRepo}`)
          ? 'translategemma:4b'
          : draft.translatorLocalModel
    : draft.translatorLocalModel;
  const asrMb = isLocalAsr ? estimateAsrVramMb(draft.localAsrBackend, vramAsrModel) : 0;
  const translatorMb = estimateTranslatorVramMb(vramTranslatorModel, draft.translatorSource === 'cloud');
  const vramUnknown = asrMb === null || translatorMb === null;
  const vramTotal = asrMb !== null && translatorMb !== null ? asrMb + translatorMb : null;
  const gpu = localStatus?.gpu ?? null;
  const vramOver = vramTotal !== null && gpu !== null && vramTotal > gpu.vramMb;

  const vramAsrLabel = !isLocalAsr
    ? 'ASR: Cloud (0 GB)'
    : asrMb === null
      ? 'ASR: không ước tính được'
      : `ASR ~${formatGb(asrMb)}`;
  const vramTranslatorLabel =
    draft.translatorSource === 'cloud'
      ? 'Dịch: Cloud (0 GB)'
      : translatorMb === null
        ? 'Dịch: không ước tính được'
        : `Dịch ~${formatGb(translatorMb)}`;
  const vramSummaryText = `${vramAsrLabel} + ${vramTranslatorLabel} → Tổng ${
    vramTotal !== null ? `~${formatGb(vramTotal)}` : 'không xác định'
  }${gpu ? ` / GPU ${gpu.name} ~${formatGb(gpu.vramMb)}` : ' / chưa phát hiện GPU NVIDIA'}`;

  const ggufReadyForInstall =
    draft.translatorGgufSource === 'url'
      ? Boolean(draft.translatorGgufUrl.trim())
      : draft.translatorGgufSource === 'file'
        ? Boolean(draft.translatorGgufPath.trim())
        : Boolean(draft.translatorGgufRepo.trim() && draft.translatorGgufFile.trim());

  return (
    <>
      {/* --- provider choice --- */}
      <section className="form-section">
        <div className="form-section-head">
          <span className="form-section-icon">
            <Icon name="zap" size={16} />
          </span>
          <div>
            <h3>Nhà cung cấp phiên dịch realtime</h3>
            <p>
              Chọn cách nhận dạng giọng nói và dịch Việt ↔ Anh. Với OpenAI-compatible STT và Local, bước dịch dùng LLM
              riêng (Local hoặc Cloud) — chọn độc lập với ASR.
            </p>
          </div>
        </div>
        <div className="provider-cards three" role="radiogroup" aria-label="Nhà cung cấp phiên dịch realtime">
          <button
            type="button"
            role="radio"
            aria-checked={draft.realtimeProvider === 'soniox'}
            data-provider="soniox"
            className={`provider-card ${draft.realtimeProvider === 'soniox' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('soniox')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">Soniox (Cloud)</span>
              <span className="provider-tag">STT + dịch</span>
              <span className="provider-card-desc">stt-rt-v6 hai chiều vi↔en trong một khóa duy nhất, độ trễ thấp.</span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={draft.realtimeProvider === 'openai-stt'}
            data-provider="openai-stt"
            className={`provider-card ${draft.realtimeProvider === 'openai-stt' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('openai-stt')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">OpenAI-compatible STT</span>
              <span className="provider-tag">STT + dịch LLM</span>
              <span className="provider-card-desc">
                OpenAI Realtime (gpt-live-transcribe) hoặc Speaches/Whisper-server; bước dịch dùng LLM local/cloud.
              </span>
            </span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={draft.realtimeProvider === 'local'}
            data-provider="local"
            className={`provider-card ${draft.realtimeProvider === 'local' ? 'is-selected' : ''}`}
            onClick={() => selectProvider('local')}
          >
            <span className="provider-radio" aria-hidden="true" />
            <span className="provider-card-body">
              <span className="provider-card-title">Local (ASR trên máy)</span>
              <span className="provider-tag">Riêng tư</span>
              <span className="provider-card-desc">
                faster-whisper hoặc Qwen3-ASR chạy trên Windows/WSL; dịch local hoặc cloud tùy VRAM.
              </span>
            </span>
          </button>
        </div>
      </section>

      {/* --- Soniox --- */}
      {draft.realtimeProvider === 'soniox' && (
        <section className="form-section" data-panel="soniox">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Icon name="shield" size={16} />
            </span>
            <div>
              <h3>Soniox</h3>
              <p>Soniox tự nhận dạng và dịch vi↔en; không cần cấu hình bộ dịch riêng. Khóa được mã hóa bằng Windows DPAPI.</p>
            </div>
          </div>
          <div className="key-field">
            <div className="key-field-head">
              <label htmlFor="soniox-key">Soniox API Key</label>
              <KeyStatusChip
                source={draft.clearSoniox ? null : settings.sonioxKeySource}
                hint={settings.sonioxKeyHint}
                cleared={draft.clearSoniox}
              />
            </div>
            <div className="input-with-actions">
              <input
                id="soniox-key"
                className="input"
                type={showSoniox ? 'text' : 'password'}
                value={draft.sonioxKey}
                onChange={(e) => {
                  set('sonioxKey', e.target.value);
                  if (e.target.value) set('clearSoniox', false);
                }}
                placeholder={
                  settings.hasSonioxKey && !draft.clearSoniox
                    ? 'Nhập khóa mới để thay thế khóa hiện tại…'
                    : 'Dán khóa Soniox'
                }
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowSoniox((v) => !v)}
                title={showSoniox ? 'Ẩn khóa' : 'Hiện khóa'}
                aria-label={showSoniox ? 'Ẩn khóa Soniox' : 'Hiện khóa Soniox'}
              >
                <Icon name={showSoniox ? 'eyeOff' : 'eye'} size={16} />
              </button>
            </div>
            <div className="key-field-foot">
              <span>
                Nhận dạng giọng nói &amp; dịch Việt ↔ Anh realtime (stt-rt-v6).{' '}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => void window.vnote.app.openExternal('https://console.soniox.com')}
                >
                  Lấy khóa tại console.soniox.com
                </button>
              </span>
              {settings.sonioxKeySource === 'settings' && (
                <button
                  type="button"
                  className="link-btn is-danger"
                  onClick={() => {
                    set('clearSoniox', !draft.clearSoniox);
                    if (!draft.clearSoniox) set('sonioxKey', '');
                  }}
                >
                  {draft.clearSoniox ? 'Hoàn tác' : 'Xóa khóa đã lưu'}
                </button>
              )}
            </div>
          </div>
          <div className="form-row two">
            <div className="field">
              <label htmlFor="soniox-region">Khu vực máy chủ Soniox</label>
              <select
                id="soniox-region"
                className="select"
                value={draft.sonioxRegion}
                onChange={(e) => set('sonioxRegion', e.target.value as SonioxRegion)}
              >
                {REGION_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <span className="field-hint">Chọn khu vực gần bạn nhất để giảm độ trễ.</span>
            </div>
          </div>
        </section>
      )}

      {/* --- OpenAI-compatible STT --- */}
      {draft.realtimeProvider === 'openai-stt' && (
        <section className="form-section" data-panel="openai-stt">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Icon name="globe" size={16} />
            </span>
            <div>
              <h3>OpenAI-compatible STT</h3>
              <p>
                Kết nối tới OpenAI Realtime hoặc server tương thích OpenAI (Speaches, whisper-server…). Bản gốc lấy từ
                STT, bản dịch do bộ dịch bên dưới đảm nhiệm.
              </p>
            </div>
          </div>

          <div className="provider-block">
            <div className="provider-block-head">
              <h4>Kiểu giao thức</h4>
              <p>OpenAI chính thức dùng session.update mới; server tương thích dùng giao thức phẳng cũ.</p>
            </div>
            <div className="option-grid two" role="radiogroup" aria-label="Kiểu giao thức STT">
              {(
                [
                  {
                    value: 'openai' as OpenAiSttProfile,
                    title: 'OpenAI Realtime (chính thức)',
                    desc: 'gpt-live-transcribe, /realtime?intent=transcription, tự ngắt câu phía client.'
                  },
                  {
                    value: 'openai-compatible' as OpenAiSttProfile,
                    title: 'Tương thích OpenAI (Speaches, whisper-server…)',
                    desc: 'Thêm model vào URL, VAD phía server, thường không cần khóa.'
                  }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={draft.openaiSttProfile === opt.value}
                  data-profile={opt.value}
                  className={`option-card ${draft.openaiSttProfile === opt.value ? 'is-selected' : ''}`}
                  onClick={() => {
                    set('openaiSttProfile', opt.value);
                    resetSttModels();
                    setTest(null);
                  }}
                >
                  <span className="radio-dot" aria-hidden="true" />
                  <strong>{opt.title}</strong>
                  <span>{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="preset-row">
            <span className="preset-label">Điền nhanh:</span>
            {OPENAI_STT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-chip ${
                  normalizedSttBase === normalizeOpenAiBaseUrl(preset.baseUrl) && draft.openaiSttModel === preset.model
                    ? 'is-active'
                    : ''
                }`}
                title={preset.note}
                onClick={() => applySttPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="form-row two">
            <div className="field">
              <label htmlFor="openai-stt-base-url">Base URL</label>
              <input
                id="openai-stt-base-url"
                className="input"
                value={draft.openaiSttBaseUrl}
                onChange={(e) => {
                  set('openaiSttBaseUrl', e.target.value);
                  setTest(null);
                }}
                placeholder="https://api.openai.com/v1"
                spellCheck={false}
                autoComplete="off"
              />
              <span className="field-hint">
                Thường kết thúc bằng /v1. WS URL được suy ra tự động (https → wss, http → ws) + /realtime?intent=transcription.
              </span>
            </div>
            <div className="field">
              <label htmlFor="openai-stt-model">Model STT</label>
              <div className="input-with-actions">
                <ModelPicker
                  id="openai-stt-model"
                  value={draft.openaiSttModel}
                  onChange={(v) => {
                    set('openaiSttModel', v);
                    setTest(null);
                  }}
                  options={sttModelOptions}
                  openSignal={sttModelsOpen}
                  placeholder="vd: gpt-live-transcribe"
                  ariaLabel="Model OpenAI-compatible STT"
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-fetch-models"
                  onClick={() => void fetchSttModels()}
                  disabled={sttModelsLoading}
                  title="Lấy danh sách model từ endpoint STT"
                >
                  {sttModelsLoading ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
                  {sttModelsLoading ? 'Đang tải…' : 'Lấy model'}
                </button>
              </div>
              <span className="field-hint">
                {OPENAI_STT_MODELS.find((m) => m.model === draft.openaiSttModel.trim())?.note ||
                  'Chọn preset, lấy từ endpoint hoặc nhập tên model tùy chỉnh.'}
              </span>
            </div>
          </div>

          {sttDeprecated && (
            <div className="vram-warning" role="alert">
              <Icon name="alert" size={14} />
              <div>
                <strong>gpt-4o-transcribe đã deprecated.</strong> OpenAI sẽ tắt model này ngày 26/02/2027 — nên dùng{' '}
                <strong>gpt-live-transcribe</strong>.
              </div>
            </div>
          )}

          <div className="key-field">
            <div className="key-field-head">
              <label htmlFor="openai-stt-key">API Key{sttOfficial ? ' (OpenAI)' : ' (không bắt buộc với server local)'}</label>
              <KeyStatusChip
                source={draft.clearOpenaiStt ? null : settings.openaiSttKeySource}
                hint={settings.openaiSttKeyHint}
                cleared={draft.clearOpenaiStt}
                optional={!sttOfficial}
              />
            </div>
            <div className="input-with-actions">
              <input
                id="openai-stt-key"
                className="input"
                type={showSttKey ? 'text' : 'password'}
                value={draft.openaiSttKey}
                onChange={(e) => {
                  set('openaiSttKey', e.target.value);
                  if (e.target.value) set('clearOpenaiStt', false);
                }}
                placeholder={
                  settings.hasOpenAiSttKey && !draft.clearOpenaiStt
                    ? 'Nhập khóa mới để thay thế khóa hiện tại…'
                    : sttOfficial
                      ? 'Dán khóa OpenAI (sk-…)'
                      : 'Dán khóa API (bỏ trống nếu server không cần khóa)'
                }
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowSttKey((v) => !v)}
                title={showSttKey ? 'Ẩn khóa' : 'Hiện khóa'}
                aria-label={showSttKey ? 'Ẩn khóa OpenAI STT' : 'Hiện khóa OpenAI STT'}
              >
                <Icon name={showSttKey ? 'eyeOff' : 'eye'} size={16} />
              </button>
            </div>
            <div className="key-field-foot">
              <span>
                {sttOfficial ? (
                  <>
                    Dùng cho OpenAI Realtime API.{' '}
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => void window.vnote.app.openExternal('https://platform.openai.com/api-keys')}
                    >
                      Lấy khóa tại platform.openai.com
                    </button>
                  </>
                ) : (
                  'Áp dụng cho server tương thích OpenAI tùy chỉnh (ví dụ Speaches tại http://localhost:8000/v1).'
                )}
              </span>
              {settings.openaiSttKeySource === 'settings' && (
                <button
                  type="button"
                  className="link-btn is-danger"
                  onClick={() => {
                    set('clearOpenaiStt', !draft.clearOpenaiStt);
                    if (!draft.clearOpenaiStt) set('openaiSttKey', '');
                  }}
                >
                  {draft.clearOpenaiStt ? 'Hoàn tác' : 'Xóa khóa đã lưu'}
                </button>
              )}
            </div>
          </div>

          {sttModelsMessage && (
            <div className="model-list-note">
              <Icon name="checkCircle" size={13} />
              {sttModelsMessage}
            </div>
          )}
          {sttModelsError && (
            <div className="inline-error is-flat" role="alert">
              <Icon name="alert" size={14} />
              <span>{sttModelsError}</span>
            </div>
          )}
        </section>
      )}

      {/* --- Local ASR --- */}
      {draft.realtimeProvider === 'local' && (
        <section className="form-section" data-panel="local">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Icon name="monitor" size={16} />
            </span>
            <div>
              <h3>Engine ASR local</h3>
              <p>
                VNote không tự cài gì cả — bạn bấm nút cài khi muốn. Có thể cài trên Windows hoặc qua WSL; hỗ trợ mọi
                model preset hoặc nhập tay (HF repo / đường dẫn local).
              </p>
            </div>
          </div>

          <div className="chip-line">
            <span className="chip chip-info">
              <Icon name="monitor" size={12} />
              {gpu ? `GPU ${gpu.name} · ${formatGb(gpu.vramMb)} VRAM` : 'Không phát hiện GPU NVIDIA (nvidia-smi)'}
            </span>
            <span className={`chip ${localStatus?.uvAvailable ? 'chip-ok' : 'chip-neutral'}`}>
              <Icon name={localStatus?.uvAvailable ? 'checkCircle' : 'info'} size={12} />
              {localStatus?.uvAvailable ? 'uv đã có sẵn' : 'uv sẽ được tải khi cài'}
            </span>
            <span className={`chip ${localStatus?.engine.running ? 'chip-ok' : 'chip-neutral'}`}>
              <Icon name={localStatus?.engine.running ? 'checkCircle' : 'info'} size={12} />
              {localStatus?.engine.running ? 'Engine ASR đang chạy' : 'Engine ASR chưa chạy'}
            </span>
          </div>

          <div className="field">
            <label>Nền tảng chạy engine</label>
            <div className="option-grid three" role="radiogroup" aria-label="Nền tảng engine local">
              {RUNTIME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={draft.localRuntime === opt.value}
                  data-runtime={opt.value}
                  className={`option-card ${draft.localRuntime === opt.value ? 'is-selected' : ''}`}
                  onClick={() => {
                    set('localRuntime', opt.value);
                    setTest(null);
                  }}
                >
                  <span className="radio-dot" aria-hidden="true" />
                  <strong>{opt.title}</strong>
                  <span>{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {draft.localRuntime === 'wsl' && (
            <div className="field wsl-picker" data-testid="wsl-picker">
              <label htmlFor="wsl-distro">WSL distro</label>
              {distros.length > 0 ? (
                <div className="input-with-actions">
                  <select
                    id="wsl-distro"
                    data-testid="wsl-distro-select"
                    className="select"
                    value={draft.localWslDistro}
                    onChange={(e) => {
                      set('localWslDistro', e.target.value);
                      setTest(null);
                    }}
                  >
                    {distros.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name}
                        {d.isDefault ? ' (mặc định)' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void onRefreshLocal()}
                    title="Làm mới danh sách distro và trạng thái cài đặt"
                    aria-label="Làm mới WSL distro"
                  >
                    <Icon name="refresh" size={16} />
                  </button>
                </div>
              ) : (
                <div className="empty-hint" data-testid="wsl-empty-hint">
                  <Icon name="info" size={14} />
                  <div>
                    <strong>Chưa có WSL distro nào.</strong> Mở PowerShell (quản trị viên) và chạy lệnh sau, khởi động
                    lại nếu được yêu cầu, rồi bấm <em>Kiểm tra lại</em>:
                    <div className="copy-line">
                      <code>wsl --install -d Ubuntu</code>
                      <button
                        type="button"
                        className="copy-btn"
                        onClick={() => void window.vnote.app.copyText('wsl --install -d Ubuntu')}
                      >
                        <Icon name="copy" size={12} /> Chép
                      </button>
                    </div>
                    <button type="button" className="btn btn-secondary btn-small" onClick={() => void onRefreshLocal()}>
                      <Icon name="refresh" size={13} /> Kiểm tra lại
                    </button>
                  </div>
                </div>
              )}
              {distros.length > 0 && (
                <span className="field-hint">
                  Engine, llama.cpp (nếu cài) và model sẽ được cài riêng trong distro này. Đổi distro xem trạng thái cài
                  đặt riêng của từng distro.
                </span>
              )}
            </div>
          )}

          {draft.localRuntime === 'external' && (
            <div className="field">
              <label htmlFor="local-engine-url">URL engine có sẵn (WebSocket)</label>
              <input
                id="local-engine-url"
                className="input"
                value={draft.localEngineUrl}
                onChange={(e) => {
                  set('localEngineUrl', e.target.value);
                  setTest(null);
                }}
                placeholder="ws://127.0.0.1:8765/ws/transcribe"
                spellCheck={false}
                autoComplete="off"
              />
              <span className="field-hint">
                Engine sidecar của VNote chạy bằng <code>python -m vnote_local.server</code> hoặc server tương thích giao
                thức này. Xem Hướng dẫn để có lệnh chạy thủ công.
              </span>
            </div>
          )}

          <div className="field">
            <label>Backend ASR</label>
            <div className="option-grid two" role="radiogroup" aria-label="Backend ASR">
              {BACKEND_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={draft.localAsrBackend === opt.value}
                  data-backend={opt.value}
                  className={`option-card ${draft.localAsrBackend === opt.value ? 'is-selected' : ''}`}
                  onClick={() => {
                    set('localAsrBackend', opt.value);
                    setTest(null);
                  }}
                >
                  <span className="radio-dot" aria-hidden="true" />
                  <strong>{opt.title}</strong>
                  <span>{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-row two">
            <div className="field">
              <label htmlFor="local-asr-model">
                Model {draft.localAsrBackend === 'qwen3-asr' ? 'Qwen3-ASR' : 'faster-whisper'}
              </label>
              <ModelPicker
                id="local-asr-model"
                value={draft.localAsrBackend === 'qwen3-asr' ? draft.localQwenModel : draft.localFasterWhisperModel}
                onChange={(v) => {
                  if (draft.localAsrBackend === 'qwen3-asr') set('localQwenModel', v);
                  else set('localFasterWhisperModel', v);
                  setTest(null);
                }}
                options={asrPresets.map((p) => p.model)}
                placeholder={
                  draft.localAsrBackend === 'qwen3-asr'
                    ? 'vd: Qwen/Qwen3-ASR-1.7B hoặc đường dẫn local'
                    : 'vd: large-v3-turbo hoặc org/repo-ct2'
                }
                ariaLabel="Model ASR local"
              />
              <span className="field-hint">
                {activeAsrPreset
                  ? `${activeAsrPreset.note} Tải ~${formatGb(activeAsrPreset.downloadMb)}.`
                  : draft.localAsrBackend === 'qwen3-asr'
                    ? 'Preset hoặc nhập bất kỳ checkpoint Qwen3-ASR / bản fine-tune nào (HF repo ID hoặc đường dẫn local).'
                    : 'Preset hoặc nhập bất kỳ repo CTranslate2 nào trên Hugging Face hoặc thư mục model local (định dạng CT2).'}
              </span>
            </div>
            <div className="field">
              <label htmlFor="local-asr-device">Thiết bị</label>
              <select
                id="local-asr-device"
                className="select"
                value={draft.localAsrDevice}
                onChange={(e) => set('localAsrDevice', e.target.value as SettingsDraft['localAsrDevice'])}
              >
                <option value="cuda">CUDA (GPU NVIDIA — khuyến nghị)</option>
                <option value="cpu">CPU (chậm hơn; nên dùng kèm Cloud translator)</option>
              </select>
              {draft.localAsrBackend === 'qwen3-asr' && (
                <>
                  <label htmlFor="local-qwen-runtime" className="label-sub">
                    Runtime Qwen3-ASR
                  </label>
                  <select
                    id="local-qwen-runtime"
                    className="select"
                    value={effectiveQwenRuntime}
                    onChange={(e) => set('localQwenRuntime', e.target.value as SettingsDraft['localQwenRuntime'])}
                  >
                    <option value="transformers">transformers (chunk + VAD — Windows/WSL)</option>
                    <option value="vllm">vLLM (streaming thật — cần WSL)</option>
                  </select>
                  {effectiveQwenRuntime !== 'vllm' && draft.localRuntime !== 'wsl' && (
                    <span className="field-hint">
                      Qwen3-ASR streaming thật cần vLLM trong WSL. Trên Windows engine chạy transformers theo chunk + VAD.
                    </span>
                  )}
                </>
              )}
              {!localStatus && <span className="field-hint">Đang kiểm tra môi trường local…</span>}
            </div>
          </div>

          {draft.localAsrBackend === 'faster-whisper' &&
            /turbo/i.test(asrModel) &&
            [draft.myLanguage, draft.counterpartLanguage].some((code) => ['zh', 'ja', 'ko'].includes(normalizeLanguageCode(code))) && (
              <div className="model-list-note is-warn" data-testid="cjk-model-hint">
                <Icon name="alert" size={13} />
                <span>
                  Tiếng Trung/Nhật/Hàn: <strong>Qwen3-ASR 1.7B</strong> hoặc faster-whisper <strong>large-v3</strong> nhận
                  dạng tốt hơn large-v3-turbo.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      set('localAsrBackend', 'qwen3-asr');
                      set('localQwenModel', 'Qwen/Qwen3-ASR-1.7B');
                    }}
                  >
                    Chọn Qwen3-ASR 1.7B
                  </button>
                </span>
              </div>
            )}

          <div className="local-actions">
            <button
              type="button"
              className={`btn btn-small ${draft.localRuntime === 'windows' ? 'btn-primary' : 'btn-secondary'}`}
              data-testid="install-asr-windows"
              disabled={!asrModel.trim()}
              onClick={() => void startInstall('asr', 'windows')}
              title="Cài venv Python + backend ASR + model vào %APPDATA%\\VNote\\local-engine"
            >
              <Icon name="download" size={14} /> Cài trên Windows
            </button>
            <button
              type="button"
              className={`btn btn-small ${draft.localRuntime === 'wsl' ? 'btn-primary' : 'btn-secondary'}`}
              data-testid="install-asr-wsl"
              disabled={!asrModel.trim() || !wslReady}
              onClick={() => void startInstall('asr', 'wsl')}
              title={
                wslReady
                  ? `Cài vào WSL distro ${draft.localWslDistro}`
                  : 'Cần có ít nhất một WSL distro và chọn distro trước'
              }
            >
              <Icon name="download" size={14} /> Cài qua WSL
            </button>
            <button
              type="button"
              className="btn btn-small btn-secondary"
              data-testid="guide-asr-btn"
              onClick={() => openGuide(draft.localAsrBackend, asrModel)}
            >
              <Icon name="helpCircle" size={14} /> Hướng dẫn cài &amp; kết nối
            </button>
            {anyAsrInstalled && (
              <button
                type="button"
                className="btn btn-small btn-danger-ghost"
                data-testid="uninstall-asr-btn"
                disabled={sessionActive}
                title={sessionActive ? 'Không thể gỡ khi phiên dịch đang chạy' : 'Gỡ engine ASR do VNote cài'}
                onClick={() => openUninstall('asr')}
              >
                <Icon name="trash" size={14} /> Gỡ cài đặt
              </button>
            )}
          </div>
          <div className="install-status-line">
            <span>
              Windows: {windowsAsrInstalled ? `đã cài${localStatus?.windows.asr.model ? ` (${localStatus.windows.asr.model})` : ''}` : 'chưa cài'}
            </span>
            <span>
              WSL {draft.localWslDistro || '—'}: {wslAsrInstalled ? `đã cài${localStatus?.wsl[draft.localWslDistro]?.asr.model ? ` (${localStatus.wsl[draft.localWslDistro].asr.model})` : ''}` : 'chưa cài'}
            </span>
          </div>

          {draft.localRuntime !== 'external' && (
            <div className="speaker-support" data-testid="speaker-support">
              <div className="speaker-support-head">
                <div className="speaker-support-text">
                  <strong>
                    <Icon name="users" size={14} /> Phân biệt người nói (speaker diarization)
                  </strong>
                  <span>
                    Tách người nói theo giọng ngay trên máy: Hệ thống → <em>Đối tác 1/2…</em>; Mic → <em>Bạn</em>,{' '}
                    <em>Bạn 2/3…</em>. Không gửi thêm audio đi đâu. Cần tải model giọng nói (~28 MB) một lần.
                  </span>
                </div>
                {speakersInstalled ? (
                  <span className="chip chip-ok" data-testid="speakers-installed-chip">
                    <Icon name="checkCircle" size={12} /> Đã có model phân biệt người nói
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    data-testid="install-speakers-btn"
                    disabled={sessionActive || !speakerRuntimeReady}
                    onClick={() => void startInstall('speakers', draft.localRuntime as 'windows' | 'wsl')}
                    title={
                      sessionActive
                        ? 'Không tải khi phiên dịch đang chạy'
                        : speakerRuntimeReady
                          ? 'Tải sherpa-onnx + model giọng nói vào engine local đã cài (một lần)'
                          : 'Cần cài engine ASR cho nền tảng này trước'
                    }
                  >
                    <Icon name="download" size={14} /> Tải model phân biệt người nói (~28 MB)
                  </button>
                )}
              </div>
              <div className="speaker-support-toggle">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.speakerDetection}
                  className={`switch ${draft.speakerDetection ? 'is-on' : ''}`}
                  data-testid="speaker-detection-switch"
                  onClick={() => set('speakerDetection', !draft.speakerDetection)}
                  aria-label="Bật phân biệt người nói"
                >
                  <span className="switch-thumb" />
                </button>
                <span>
                  {draft.speakerDetection
                    ? 'Bật — gắn nhãn người nói khi có model (bấm vào nhãn trên thẻ hội thoại để đổi tên).'
                    : 'Tắt — mọi lượt Hệ thống là “Đối tác”, Mic là “Bạn”.'}
                </span>
              </div>
              {!speakersInstalled && speakerRuntimeReady && (
                <span className="field-hint" data-testid="speakers-hint">
                  Chưa có model: engine local vẫn dịch bình thường và dùng nhãn “Đối tác” / “Bạn”. Với engine có sẵn, hãy
                  tự cài model và truyền <code>--speaker-model</code> (hoặc đặt <code>VNOTE_SPEAKER_MODEL</code>).
                </span>
              )}
            </div>
          )}
        </section>
      )}

      {/* --- Translator (shared by OpenAI STT and Local ASR) --- */}
      {draft.realtimeProvider !== 'soniox' && (
        <section className="form-section" data-panel="translator">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Icon name="globe" size={16} />
            </span>
            <div>
              <h3>Bộ dịch (dùng chung cho STT và ASR local)</h3>
              <p>
                Chọn độc lập với ASR: Local (OpenAI-compatible) hoặc Cloud. Cấu hình mỗi bên được giữ riêng; đổi qua lại
                chỉ cần lưu cài đặt rồi bắt đầu phiên mới.
              </p>
            </div>
          </div>

          <div className="provider-cards two" role="radiogroup" aria-label="Nguồn bộ dịch">
            <button
              type="button"
              role="radio"
              aria-checked={draft.translatorSource === 'local'}
              data-source="local"
              className={`provider-card ${draft.translatorSource === 'local' ? 'is-selected' : ''}`}
              onClick={() => selectTranslatorSource('local')}
            >
              <span className="provider-radio" aria-hidden="true" />
              <span className="provider-card-body">
                <span className="provider-card-title">Local (OpenAI-compatible)</span>
                <span className="provider-tag">llama.cpp / Ollama / LM Studio / vLLM</span>
                <span className="provider-card-desc">
                  Không cần Ollama: VNote có thể cài llama.cpp CUDA + GGUF, hoặc kết nối server có sẵn. Riêng tư, không
                  tốn phí API.
                </span>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={draft.translatorSource === 'cloud'}
              data-source="cloud"
              className={`provider-card ${draft.translatorSource === 'cloud' ? 'is-selected' : ''}`}
              onClick={() => selectTranslatorSource('cloud')}
            >
              <span className="provider-radio" aria-hidden="true" />
              <span className="provider-card-body">
                <span className="provider-card-title">Cloud</span>
                <span className="provider-tag">OpenAI-compatible / Anthropic-compatible</span>
                <span className="provider-card-desc">
                  Phù hợp máy 8GB hoặc không đủ VRAM: chỉ gửi transcript (không gửi audio) tới nhà cung cấp.
                </span>
              </span>
            </button>
          </div>

          {draft.translatorSource === 'local' ? (
            <div className="provider-panel" data-translator-panel="local">
              <div className="preset-row">
                <span className="preset-label">Engine:</span>
                {TRANSLATOR_LOCAL_ENGINES.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-chip ${
                      baseUrlPort(draft.translatorLocalBaseUrl) === baseUrlPort(preset.baseUrl) &&
                      normalizeOpenAiBaseUrl(preset.baseUrl) === normalizedLocalBase ||
                      (preset.id === 'llama-cpp' && managedLlama)
                        ? 'is-active'
                        : ''
                    }`}
                    title={preset.note}
                    onClick={() => {
                      set('translatorLocalBaseUrl', preset.baseUrl);
                      if (preset.model) set('translatorLocalModel', preset.model);
                      resetLocalModels();
                      setTest(null);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="form-row two">
                <div className="field">
                  <label htmlFor="translator-local-base-url">Base URL</label>
                  <input
                    id="translator-local-base-url"
                    className="input"
                    value={draft.translatorLocalBaseUrl}
                    onChange={(e) => {
                      set('translatorLocalBaseUrl', e.target.value);
                      setTest(null);
                    }}
                    placeholder="http://localhost:11434/v1"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <span className="field-hint">
                    {translatorEnginePreset?.note || 'Nhập Base URL của server OpenAI-compatible (thường kết thúc bằng /v1).'}
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="translator-local-model">Model dịch</label>
                  <div className="input-with-actions">
                    <ModelPicker
                      id="translator-local-model"
                      value={draft.translatorLocalModel}
                      onChange={(v) => {
                        set('translatorLocalModel', v);
                        setTest(null);
                      }}
                      options={localModelOptions}
                      openSignal={localModelsOpen}
                      placeholder="vd: translategemma:12b"
                      ariaLabel="Model bộ dịch local"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-fetch-models"
                      onClick={() => void fetchLocalModels()}
                      disabled={localModelsLoading}
                      title="Lấy danh sách model từ server local"
                    >
                      {localModelsLoading ? (
                        <span className="spinner spinner-sm" aria-hidden="true" />
                      ) : (
                        <Icon name="refresh" size={14} />
                      )}
                      {localModelsLoading ? 'Đang tải…' : 'Lấy model'}
                    </button>
                  </div>
                  <span className="field-hint">
                    {managedLlama
                      ? 'llama.cpp của VNote luôn phục vụ alias “translategemma” — giữ model là translategemma để khớp.'
                      : 'Chọn preset hoặc nhập bất kỳ tag/model nào server đang phục vụ (Ollama tag, model LM Studio/vLLM…).'}
                  </span>
                </div>
              </div>

              {managedLlama && draft.translatorLocalModel.trim() !== LLAMA_SERVER_ALIAS && (
                <div className="model-list-note is-warn">
                  <Icon name="alert" size={13} />
                  Model đang đặt là “{draft.translatorLocalModel || '(trống)'}” nhưng llama.cpp do VNote chạy dùng alias{' '}
                  <code>{LLAMA_SERVER_ALIAS}</code>.
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => set('translatorLocalModel', LLAMA_SERVER_ALIAS)}
                  >
                    Đặt thành {LLAMA_SERVER_ALIAS}
                  </button>
                </div>
              )}

              {managedLlama && (
                <div className="gguf-box">
                  <div className="form-row two">
                    <div className="field">
                      <label htmlFor="gguf-source">Nguồn model GGUF cho llama.cpp</label>
                      <select
                        id="gguf-source"
                        data-testid="gguf-source"
                        className="select"
                        value={draft.translatorGgufSource}
                        onChange={(e) => {
                          set('translatorGgufSource', e.target.value as TranslatorGgufSource);
                          setTest(null);
                        }}
                      >
                        <option value="preset">Preset TranslateGemma (khuyến nghị)</option>
                        <option value="hf">Hugging Face repo + file (.gguf)</option>
                        <option value="url">URL trực tiếp tới file .gguf</option>
                        <option value="file">File .gguf đã có trên máy</option>
                      </select>
                    </div>
                    <div className="field">
                      <span className="field-label">Đang dùng</span>
                      <div className="gguf-current">
                        <Icon name="folder" size={13} />
                        <span>{describeGgufSpec({ ggufSource: draft.translatorGgufSource, ggufRepo: draft.translatorGgufRepo, ggufFile: draft.translatorGgufFile, ggufUrl: draft.translatorGgufUrl, ggufPath: draft.translatorGgufPath })}</span>
                      </div>
                      {activeGgufPreset && (
                        <span className="field-hint">
                          {activeGgufPreset.note} Tải ~{formatGb(activeGgufPreset.downloadMb)}.
                        </span>
                      )}
                    </div>
                  </div>

                  {draft.translatorGgufSource === 'preset' && (
                    <div className="preset-row">
                      {TRANSLATOR_GGUF_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`preset-chip ${activeGgufPreset?.id === preset.id ? 'is-active' : ''}`}
                          title={preset.note}
                          onClick={() => setGgufPreset(preset)}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {(draft.translatorGgufSource === 'preset' || draft.translatorGgufSource === 'hf') && (
                    <div className="form-row two">
                      <div className="field">
                        <label htmlFor="gguf-repo">Hugging Face repo</label>
                        <input
                          id="gguf-repo"
                          className="input"
                          value={draft.translatorGgufRepo}
                          onChange={(e) => set('translatorGgufRepo', e.target.value)}
                          placeholder="mradermacher/translategemma-12b-it-GGUF"
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="gguf-file">Tên file .gguf trong repo</label>
                        <input
                          id="gguf-file"
                          className="input"
                          value={draft.translatorGgufFile}
                          onChange={(e) => set('translatorGgufFile', e.target.value)}
                          placeholder="translategemma-12b-it.Q4_K_M.gguf"
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </div>
                    </div>
                  )}
                  {draft.translatorGgufSource === 'url' && (
                    <div className="field">
                      <label htmlFor="gguf-url">URL file GGUF</label>
                      <input
                        id="gguf-url"
                        className="input"
                        value={draft.translatorGgufUrl}
                        onChange={(e) => set('translatorGgufUrl', e.target.value)}
                        placeholder="https://huggingface.co/.../model.gguf"
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </div>
                  )}
                  {draft.translatorGgufSource === 'file' && (
                    <div className="field">
                      <label htmlFor="gguf-path">Đường dẫn file GGUF trên máy</label>
                      <input
                        id="gguf-path"
                        className="input"
                        value={draft.translatorGgufPath}
                        onChange={(e) => set('translatorGgufPath', e.target.value)}
                        placeholder="D:\models\translategemma-12b-it.Q4_K_M.gguf"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <span className="field-hint">
                        Với WSL, dùng đường dẫn nhìn từ trong distro (ví dụ /mnt/d/models/...).
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="local-actions">
                  {managedLlama && (
                    <>
                      <button
                        type="button"
                        className={`btn btn-small ${draft.localRuntime === 'windows' ? 'btn-primary' : 'btn-secondary'}`}
                        data-testid="install-translator-windows"
                        disabled={!ggufReadyForInstall}
                        onClick={() => void startInstall('translator', 'windows')}
                        title="Cài llama.cpp CUDA + GGUF vào %APPDATA%\\VNote\\local-engine"
                      >
                        <Icon name="download" size={14} /> Cài llama.cpp trên Windows
                      </button>
                      <button
                        type="button"
                        className={`btn btn-small ${draft.localRuntime === 'wsl' ? 'btn-primary' : 'btn-secondary'}`}
                        data-testid="install-translator-wsl"
                        disabled={!ggufReadyForInstall || !wslReady}
                        onClick={() => void startInstall('translator', 'wsl')}
                        title={
                          wslReady
                            ? `Cài llama.cpp + GGUF vào WSL distro ${draft.localWslDistro}`
                            : 'Cần có ít nhất một WSL distro và chọn distro trước'
                        }
                      >
                        <Icon name="download" size={14} /> Cài llama.cpp qua WSL
                      </button>
                    </>
                  )}
                  {translatorEngine === 'ollama' && (
                    <button
                      type="button"
                      className="btn btn-small btn-secondary"
                      data-testid="ollama-pull-btn"
                      disabled={!localStatus?.ollama.reachable || !draft.translatorLocalModel.trim()}
                      onClick={() => void startOllamaPull()}
                      title={
                        localStatus?.ollama.reachable
                          ? 'Gọi Ollama /api/pull để tải model'
                          : 'Không thấy Ollama tại localhost:11434 — xem Hướng dẫn hoặc dùng llama.cpp'
                      }
                    >
                      <Icon name="download" size={14} /> Tải model bằng Ollama
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-small btn-secondary"
                    data-testid="guide-translator-btn"
                    onClick={() => openGuide(translatorEngine, draft.translatorLocalModel)}
                  >
                    <Icon name="helpCircle" size={14} /> Hướng dẫn cài &amp; kết nối
                  </button>
                  {managedLlama && anyManagedTranslatorInstalled && (
                    <button
                      type="button"
                      className="btn btn-small btn-danger-ghost"
                      data-testid="uninstall-translator-btn"
                      disabled={sessionActive}
                      title={sessionActive ? 'Không thể gỡ khi phiên dịch đang chạy' : 'Gỡ llama.cpp + GGUF do VNote cài'}
                      onClick={() => openUninstall('translator')}
                    >
                      <Icon name="trash" size={14} /> Gỡ cài đặt
                    </button>
                  )}
              </div>

              {translatorEngine === 'ollama' && (
                <div className="install-status-line">
                  <span>
                    Ollama: {localStatus?.ollama.reachable ? 'đang chạy' : 'chưa thấy tại localhost:11434'}
                    {localStatus?.ollama.models.length
                      ? ` · ${localStatus.ollama.models.length} model đã tải`
                      : ''}
                  </span>
                </div>
              )}
              {managedLlama && (
                <div className="install-status-line">
                  <span>Windows: {windowsTranslatorInstalled ? 'llama.cpp đã cài' : 'chưa cài'}</span>
                  <span>
                    WSL {draft.localWslDistro || '—'}: {wslTranslatorInstalled ? 'llama.cpp đã cài' : 'chưa cài'}
                  </span>
                </div>
              )}

              {localModelsMessage && (
                <div className="model-list-note">
                  <Icon name="checkCircle" size={13} />
                  {localModelsMessage}
                </div>
              )}
              {localModelsError && (
                <div className="inline-error is-flat" role="alert">
                  <Icon name="alert" size={14} />
                  <span>{localModelsError}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="provider-panel" data-translator-panel="cloud">
              <div className="option-grid two" role="radiogroup" aria-label="Giao thức bộ dịch cloud">
                <button
                  type="button"
                  role="radio"
                  aria-checked={cloudProtocol === 'openai'}
                  data-protocol="openai"
                  className={`option-card ${cloudProtocol === 'openai' ? 'is-selected' : ''}`}
                  onClick={() => selectCloudProtocol('openai')}
                >
                  <span className="radio-dot" aria-hidden="true" />
                  <strong>OpenAI-compatible</strong>
                  <span>OpenAI, OpenRouter, Qwen (DashScope), DeepSeek, Gemini, Groq, xAI… qua /chat/completions.</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={cloudProtocol === 'anthropic'}
                  data-protocol="anthropic"
                  className={`option-card ${cloudProtocol === 'anthropic' ? 'is-selected' : ''}`}
                  onClick={() => selectCloudProtocol('anthropic')}
                >
                  <span className="radio-dot" aria-hidden="true" />
                  <strong>Anthropic-compatible</strong>
                  <span>Claude chính thức hoặc gateway Messages API tùy chỉnh.</span>
                </button>
              </div>

              <div className="preset-row">
                <span className="preset-label">Điền nhanh:</span>
                {cloudPresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-chip ${activeCloudPreset?.id === preset.id ? 'is-active' : ''}`}
                    onClick={() => applyCloudPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="form-row two">
                <div className="field">
                  <label htmlFor="translator-cloud-base-url">Base URL</label>
                  <input
                    id="translator-cloud-base-url"
                    className="input"
                    value={draft.translatorCloudBaseUrl}
                    onChange={(e) => {
                      set('translatorCloudBaseUrl', e.target.value);
                      setTest(null);
                    }}
                    placeholder={cloudProtocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <span className="field-hint">
                    {cloudProtocol === 'anthropic'
                      ? 'Endpoint Anthropic-compatible (không gồm /v1). Ứng dụng gọi {Base URL}/v1/messages.'
                      : 'Thường kết thúc bằng /v1. Ứng dụng gọi {Base URL}/chat/completions.'}
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="translator-cloud-model">Model dịch</label>
                  <div className="input-with-actions">
                    <ModelPicker
                      id="translator-cloud-model"
                      value={draft.translatorCloudModel}
                      onChange={(v) => {
                        set('translatorCloudModel', v);
                        setTest(null);
                      }}
                      options={cloudModels}
                      openSignal={cloudModelsOpen}
                      placeholder={
                        cloudProtocol === 'anthropic'
                          ? 'vd: claude-haiku-4-5'
                          : activeCloudPreset?.id === 'qwen' || activeCloudPreset?.id === 'qwen-cn'
                            ? 'vd: qwen-mt-plus (dịch) hoặc qwen-plus'
                            : 'vd: gpt-4.1-mini'
                      }
                      ariaLabel="Model bộ dịch cloud"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-fetch-models"
                      onClick={() => void fetchCloudModels()}
                      disabled={cloudModelsLoading}
                      title="Lấy danh sách model từ endpoint"
                    >
                      {cloudModelsLoading ? (
                        <span className="spinner spinner-sm" aria-hidden="true" />
                      ) : (
                        <Icon name="refresh" size={14} />
                      )}
                      {cloudModelsLoading ? 'Đang tải…' : 'Lấy model'}
                    </button>
                  </div>
                  <span className="field-hint">
                    Chọn từ danh sách hoặc nhập tay tên model bất kỳ.
                    {activeCloudPreset?.id === 'qwen' || activeCloudPreset?.id === 'qwen-cn'
                      ? ' Qwen: qwen-mt-plus / qwen-mt-turbo là model dịch chuyên dụng; qwen-plus / qwen-turbo dùng chung.'
                      : ''}
                  </span>
                </div>
              </div>

              <div className="key-field">
                <div className="key-field-head">
                  <label htmlFor="translator-cloud-key">
                    API Key{cloudProtocol === 'anthropic' || cloudProtocol === 'openai' ? ' (bắt buộc với endpoint chính thức)' : ''}
                  </label>
                  <KeyStatusChip
                    source={draft.clearTranslatorCloud ? null : settings.translatorCloudKeySource}
                    hint={settings.translatorCloudKeyHint}
                    cleared={draft.clearTranslatorCloud}
                  />
                </div>
                <div className="input-with-actions">
                  <input
                    id="translator-cloud-key"
                    className="input"
                    type={showCloudKey ? 'text' : 'password'}
                    value={draft.translatorCloudKey}
                    onChange={(e) => {
                      set('translatorCloudKey', e.target.value);
                      if (e.target.value) set('clearTranslatorCloud', false);
                    }}
                    placeholder={
                      settings.hasTranslatorCloudKey && !draft.clearTranslatorCloud
                        ? 'Nhập khóa mới để thay thế khóa hiện tại…'
                        : cloudProtocol === 'anthropic'
                          ? 'Dán khóa Anthropic/Claude (sk-ant-…)'
                          : 'Dán khóa API (sk-…)'
                    }
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setShowCloudKey((v) => !v)}
                    title={showCloudKey ? 'Ẩn khóa' : 'Hiện khóa'}
                    aria-label={showCloudKey ? 'Ẩn khóa bộ dịch cloud' : 'Hiện khóa bộ dịch cloud'}
                  >
                    <Icon name={showCloudKey ? 'eyeOff' : 'eye'} size={16} />
                  </button>
                </div>
                <div className="key-field-foot">
                  <span>
                    Khóa chỉ được dùng cho bước dịch (transcript), không gửi audio. Khóa lưu mã hóa bằng DPAPI.{' '}
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() =>
                        void window.vnote.app.openExternal(
                          cloudProtocol === 'anthropic' ? 'https://platform.claude.com' : 'https://platform.openai.com/api-keys'
                        )
                      }
                    >
                      {cloudProtocol === 'anthropic' ? 'Lấy khóa tại platform.claude.com' : 'Lấy khóa tại platform.openai.com'}
                    </button>
                  </span>
                  {settings.translatorCloudKeySource === 'settings' && (
                    <button
                      type="button"
                      className="link-btn is-danger"
                      onClick={() => {
                        set('clearTranslatorCloud', !draft.clearTranslatorCloud);
                        if (!draft.clearTranslatorCloud) set('translatorCloudKey', '');
                      }}
                    >
                      {draft.clearTranslatorCloud ? 'Hoàn tác' : 'Xóa khóa đã lưu'}
                    </button>
                  )}
                </div>
              </div>

              {cloudModelsMessage && (
                <div className="model-list-note">
                  <Icon name="checkCircle" size={13} />
                  {cloudModelsMessage}
                </div>
              )}
              {cloudModelsError && (
                <div className="inline-error is-flat" role="alert">
                  <Icon name="alert" size={14} />
                  <span>{cloudModelsError}</span>
                </div>
              )}
            </div>
          )}

          <div className="form-row three">
            <div className="field">
              <label htmlFor="translator-prompt">Kiểu prompt dịch</label>
              <select
                id="translator-prompt"
                className="select"
                value={draft.translatorPrompt}
                onChange={(e) => set('translatorPrompt', e.target.value as TranslatorPromptProfile)}
              >
                <option value="auto">Tự động (theo tên model)</option>
                <option value="translategemma">TranslateGemma (template chính thức)</option>
                <option value="generic">Generic (dịch tổng quát)</option>
              </select>
              <span className="field-hint">
                Đang dùng:{' '}
                {translatorPromptEffective === 'translategemma' ? 'template TranslateGemma' : 'prompt dịch tổng quát'}.
              </span>
            </div>
            <div className="field field-switch">
              <label>Dịch từng phần khi đang nói</label>
              <div className="switch-line">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.partialTranslation}
                  data-testid="partial-translation-toggle"
                  className={`switch ${draft.partialTranslation ? 'is-on' : ''}`}
                  onClick={() => set('partialTranslation', !draft.partialTranslation)}
                  aria-label="Dịch từng phần khi đang nói"
                >
                  <span className="switch-thumb" />
                </button>
                <span>
                  {draft.partialTranslation
                    ? 'Bật — dịch nháp ~1,2 giây/lần (tốn thêm request)'
                    : 'Tắt — chỉ dịch khi chốt câu (tiết kiệm, độ trễ cuối câu thấp hơn)'}
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* --- VRAM estimate --- */}
      {draft.realtimeProvider !== 'soniox' && (
        <section className="form-section" data-panel="vram">
          <div className="form-section-head">
            <span className="form-section-icon">
              <Icon name="info" size={16} />
            </span>
            <div>
              <h3>Ước tính VRAM</h3>
              <p>Chỉ cộng phần chạy local; bộ dịch Cloud dùng 0 GB VRAM. Model tùy chỉnh có thể không ước tính được.</p>
            </div>
          </div>
          <div className={`vram-box ${vramOver ? 'is-over' : ''}`}>
            <div className="vram-line" data-testid="vram-summary">
              <Icon name="monitor" size={14} />
              <span>{vramSummaryText}</span>
            </div>
            {vramTotal !== null && gpu !== null && (
              <div className="vram-bar" aria-hidden="true">
                <span
                  className={vramOver ? 'is-over' : ''}
                  style={{ width: `${Math.min(100, Math.round((vramTotal / gpu.vramMb) * 100))}%` }}
                />
              </div>
            )}
            {vramOver && gpu && (
              <div className="vram-warning" data-testid="vram-warning" role="alert">
                <Icon name="alert" size={14} />
                <div>
                  <strong>
                    Ước tính vượt VRAM GPU ({formatGb(gpu.vramMb)}). Có thể lỗi hết bộ nhớ hoặc chạy rất chậm. Gợi ý:
                  </strong>
                  <div className="suggestion-chips">
                    {draft.translatorSource === 'local' && (
                      <button type="button" className="btn btn-small btn-primary" onClick={() => set('translatorSource', 'cloud')}>
                        Chuyển bộ dịch sang Cloud
                      </button>
                    )}
                    {isLocalAsr && draft.localAsrBackend === 'qwen3-asr' && /1\.7b/i.test(asrModel) && (
                      <button
                        type="button"
                        className="btn btn-small btn-secondary"
                        onClick={() => set('localQwenModel', 'Qwen/Qwen3-ASR-0.6B')}
                      >
                        Dùng Qwen3-ASR 0.6B
                      </button>
                    )}
                    {isLocalAsr && draft.localAsrBackend === 'qwen3-asr' && (
                      <button
                        type="button"
                        className="btn btn-small btn-secondary"
                        onClick={() => {
                          set('localAsrBackend', 'faster-whisper');
                          set('localFasterWhisperModel', 'large-v3-turbo');
                        }}
                      >
                        Dùng faster-whisper turbo
                      </button>
                    )}
                    {draft.translatorSource === 'local' && (
                      <button
                        type="button"
                        className="btn btn-small btn-secondary"
                        onClick={() => {
                          set('translatorLocalModel', 'translategemma:4b');
                          if (managedLlama) {
                            set('translatorGgufSource', 'preset');
                            set('translatorGgufRepo', 'mradermacher/translategemma-4b-it-GGUF');
                            set('translatorGgufFile', 'translategemma-4b-it.Q4_K_M.gguf');
                          }
                        }}
                      >
                        Dùng TranslateGemma 4B
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {!gpu && isLocalAsr && (
              <div className="model-list-note is-warn">
                <Icon name="alert" size={13} />
                Không phát hiện GPU NVIDIA qua nvidia-smi. Model local sẽ chạy CPU (rất chậm) hoặc cần cài driver — cân
                nhắc chọn ASR backend faster-whisper (CPU int8) + Cloud translator.
              </div>
            )}
            {vramUnknown && (
              <div className="model-list-note">
                <Icon name="info" size={13} />
                Không ước tính được VRAM cho model tùy chỉnh — hãy chắc chắn model vừa với GPU hoặc chuyển bộ dịch sang
                Cloud.
              </div>
            )}
            <p className="field-hint vram-tip">
              Gợi ý: GPU ≥12GB → Qwen3-ASR 1.7B (WSL vLLM) hoặc faster-whisper large-v3-turbo + TranslateGemma 12B.
              GPU 8GB → faster-whisper turbo + TranslateGemma 4B, hoặc ASR local + Cloud translator.
            </p>
          </div>
        </section>
      )}

      {/* --- connection test --- */}
      <section className="form-section" data-panel="test">
        <div className="form-section-head">
          <span className="form-section-icon">
            <Icon name="zap" size={16} />
          </span>
          <div>
            <h3>Kiểm tra kết nối</h3>
            <p>Dùng cấu hình đang nhập (hoặc đã lưu) để thử nhà cung cấp realtime và bộ dịch.</p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          data-testid="realtime-test-btn"
          onClick={() => void runTest()}
          disabled={testing}
        >
          {testing ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="zap" size={15} />}
          {testing ? 'Đang kiểm tra…' : 'Kiểm tra kết nối realtime & bộ dịch'}
        </button>
        {testError && (
          <div className="inline-error is-flat" role="alert">
            <Icon name="alert" size={14} />
            <span>{testError}</span>
          </div>
        )}
        <TestLine test={test?.realtime} testId="realtime-test-result" />
        <TestLine test={test?.translator} testId="translator-test-result" />
      </section>

      <InstallLog activeTask={activeTask} running={taskRunning} result={taskResult} lines={logLines} onCancel={() => void cancelTask()} />

      {guide && <LocalGuidePanel guide={guide} distro={guideDistro} onClose={() => setGuide(null)} />}
      {confirm && (
        <UninstallDialog
          targets={uninstallTargets}
          initial={confirm}
          onCancel={() => setConfirm(null)}
          onConfirm={(component, target, purgeModels) => void doUninstall(component, target, purgeModels)}
        />
      )}
    </>
  );
}

function normalizeBaseForProtocol(baseUrl: string, protocol: TranslatorProtocol): string {
  return protocol === 'anthropic' ? normalizeAnthropicBaseUrl(baseUrl) : normalizeOpenAiBaseUrl(baseUrl);
}
