/** Canonical lower-case language code (e.g. 'vi', 'en', 'zh'), or 'other' when unknown. */
export type LangCode = string;
export type TurnChannel = 'mic' | 'system';
export type TurnStatus = 'partial' | 'final';

export interface Turn {
  id: string;
  channelId: string;
  channel: TurnChannel;
  speaker: string;
  speakerId?: string;
  sourceLang: LangCode;
  targetLang: LangCode;
  original: string;
  translation: string;
  startedAt: number;
  endedAt?: number;
  status: TurnStatus;
}

export const SUGGESTION_KINDS = ['ask', 'answer', 'clarify', 'risk', 'follow_up', 'insight'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

export const PRIORITIES = ['high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Language of AI notes and suggestions: Vietnamese, English, or bilingual (English primary + Vietnamese counterpart). */
export type NoteLanguage = 'vi' | 'en' | 'both';

/** Output language per section of the AI analysis. */
export interface OutputLanguages {
  /** Meeting notes: summary, keyPoints, decisions, actionItems, openQuestions. */
  notes: NoteLanguage;
  /** Suggestion explanation: title + detail. */
  suggestions: NoteLanguage;
  /** The spoken suggestion ("Có thể nói" / sayThis). */
  sayThis: NoteLanguage;
}

export interface ActionItem {
  task: string;
  owner: string;
  deadline: string;
  /** Vietnamese counterpart of `task` when notes are bilingual (noteLanguage = 'both'). */
  taskVi?: string;
  ownerVi?: string;
  deadlineVi?: string;
}

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  priority: Priority;
  title: string;
  detail: string;
  sayThis: string;
  /** Vietnamese counterparts when notes are bilingual. Primary fields are English in that mode. */
  titleVi?: string;
  detailVi?: string;
  sayThisVi?: string;
}

export interface MeetingAnalysis {
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: ActionItem[];
  openQuestions: string[];
  suggestions: Suggestion[];
  /** Vietnamese counterparts when notes are bilingual (noteLanguage = 'both'). */
  summaryVi?: string;
  keyPointsVi?: string[];
  decisionsVi?: string[];
  openQuestionsVi?: string[];
}

export interface MeetingBrief {
  title: string;
  userName: string;
  userRole: string;
  counterpartName: string;
  contextText: string;
  notesLanguage: NoteLanguage;
  /** Suggestion title/detail language (defaults to notesLanguage when omitted). */
  suggestionLanguage?: NoteLanguage;
  /** sayThis language (defaults to suggestionLanguage when omitted). */
  sayThisLanguage?: NoteLanguage;
}

export interface AnalyzeRequest {
  brief: MeetingBrief;
  newTurns: Turn[];
  recentTurns: Turn[];
  previous: MeetingAnalysis | null;
  mode: 'live' | 'final';
  isDemo?: boolean;
}

export interface AnalyzeResponse {
  analysis: MeetingAnalysis;
  usage: { inputTokens: number; outputTokens: number } | null;
  model: string;
  elapsedMs: number;
  provider: AiProviderId;
}

/** Text selected in the notes/suggestions panels: translate it or ask the AI about it. */
export type SelectionAssistMode = 'translate' | 'ask';

export interface SelectionAssistRequest {
  mode: SelectionAssistMode;
  text: string;
  /** Question for mode = 'ask'. */
  question?: string;
  /** Panel the text was selected in (adds context to the AI prompt). */
  source?: 'notes' | 'suggestions';
  meetingTitle?: string;
  meetingSummary?: string;
}

export interface SelectionAssistResult {
  mode: SelectionAssistMode;
  text: string;
  /** Language direction (mode = 'translate'). */
  sourceLang?: string;
  targetLang?: string;
  /** Which engine produced the result: the realtime translator or the AI notes provider. */
  provider?: 'translator' | 'ai';
  model?: string;
}

// ---------- Settings ----------

export type SonioxRegion = 'us' | 'eu' | 'jp' | 'in';
export type EndpointMode = 'fast' | 'balanced' | 'accurate';
export type AsrLanguageMode = 'fixed' | 'auto';

export type AiProviderId = 'anthropic' | 'openai' | 'copilot';
export type AnthropicJsonMode = 'auto' | 'json_schema' | 'none';
export type OpenAiJsonMode = 'auto' | 'json_schema' | 'json_object' | 'none';
export type AnthropicAuthMode = 'x-api-key' | 'bearer';

export type RealtimeProviderId = 'soniox' | 'openai-stt' | 'local';
export type OpenAiSttProfile = 'openai' | 'openai-compatible';
export type LocalRuntime = 'windows' | 'wsl' | 'external';
export type LocalAsrBackend = 'faster-whisper' | 'qwen3-asr';
export type LocalQwenRuntime = 'transformers' | 'vllm';
export type LocalAsrDevice = 'cuda' | 'cpu';
export type TranslatorSource = 'local' | 'cloud';
export type TranslatorProtocol = 'openai' | 'anthropic';
export type TranslatorPromptProfile = 'auto' | 'translategemma' | 'generic';
export type TranslatorGgufSource = 'preset' | 'hf' | 'url' | 'file';
/** System audio capture source: whole system loopback (default) or one application (Windows process loopback). */
export type SystemAudioSource = 'all' | 'app';

export interface SystemAudioApp {
  pid: number;
  /** Executable name without extension (e.g. "chrome", "Zoom", "ms-teams"). Persisted in settings. */
  processName: string;
  title: string;
}

export interface AppPreferences {
  /** Meeting notes language (summary, keyPoints, decisions, actionItems, openQuestions). */
  noteLanguage: NoteLanguage;
  /** Suggestion title + detail (explanation) language. */
  suggestionLanguage: NoteLanguage;
  /** "Có thể nói" (sayThis) language. */
  sayThisLanguage: NoteLanguage;
  autoAnalyze: boolean;
  analyzeIntervalSec: number;
  endpointMode: EndpointMode;
  captureMic: boolean;
  captureSystem: boolean;
  /** 'all' = capture every system sound (default); 'app' = capture only systemAudioApp. */
  systemAudioSource: SystemAudioSource;
  systemAudioApp: string;
  micDeviceId: string;
  userName: string;
  userRole: string;
  counterpartName: string;
  contextText: string;
  glossaryText: string;
  sonioxRegion: SonioxRegion;
  /** Language spoken by the user on the mic channel (and translation target for the counterpart channel). */
  myLanguage: string;
  /** Language spoken by the counterpart on the system channel (and translation target for the mic channel). */
  counterpartLanguage: string;
  /** fixed: lock ASR per channel to the configured language; auto: let ASR auto-detect. */
  asrLanguageMode: AsrLanguageMode;
  aiProvider: AiProviderId;
  anthropicBaseUrl: string;
  anthropicModel: string;
  anthropicJsonMode: AnthropicJsonMode;
  anthropicAuthMode: AnthropicAuthMode;
  openaiBaseUrl: string;
  openaiModel: string;
  openaiJsonMode: OpenAiJsonMode;
  copilotModel: string;

  // Realtime translation provider
  realtimeProvider: RealtimeProviderId;

  // OpenAI-compatible STT
  openaiSttProfile: OpenAiSttProfile;
  openaiSttBaseUrl: string;
  openaiSttModel: string;

  // Local ASR engine
  localRuntime: LocalRuntime;
  localWslDistro: string;
  localEngineUrl: string;
  localAsrBackend: LocalAsrBackend;
  localFasterWhisperModel: string;
  localQwenModel: string;
  localAsrDevice: LocalAsrDevice;
  localQwenRuntime: LocalQwenRuntime;
  /** On-device speaker diarization for Local ASR (requires the speaker model; safe no-op when missing). */
  speakerDetection: boolean;

  // Translator (shared by OpenAI-compatible STT and Local ASR; independent of ASR)
  translatorSource: TranslatorSource;
  translatorPrompt: TranslatorPromptProfile;
  partialTranslation: boolean;
  translatorLocalBaseUrl: string;
  translatorLocalModel: string;
  translatorGgufSource: TranslatorGgufSource;
  translatorGgufRepo: string;
  translatorGgufFile: string;
  translatorGgufUrl: string;
  translatorGgufPath: string;
  translatorCloudProtocol: TranslatorProtocol;
  translatorCloudBaseUrl: string;
  translatorCloudModel: string;
}

export type KeySource = 'settings' | 'env' | null;

export interface SettingsPublic extends AppPreferences {
  hasSonioxKey: boolean;
  sonioxKeySource: KeySource;
  sonioxKeyHint: string;
  hasAnthropicKey: boolean;
  anthropicKeySource: KeySource;
  anthropicKeyHint: string;
  hasOpenAiKey: boolean;
  openaiKeySource: KeySource;
  openaiKeyHint: string;
  hasCopilotToken: boolean;
  copilotTokenSource: KeySource;
  copilotTokenHint: string;
  hasOpenAiSttKey: boolean;
  openaiSttKeySource: KeySource;
  openaiSttKeyHint: string;
  hasTranslatorCloudKey: boolean;
  translatorCloudKeySource: KeySource;
  translatorCloudKeyHint: string;
  /** Whether the currently selected AI notes provider has enough configuration to run. */
  hasAiConfig: boolean;
  /** Whether the currently selected realtime provider (and translator, when needed) can start. */
  hasRealtimeConfig: boolean;
}

export interface SettingsPatch extends Partial<AppPreferences> {
  sonioxApiKey?: string;
  anthropicApiKey?: string;
  openaiApiKey?: string;
  openaiSttApiKey?: string;
  translatorCloudApiKey?: string;
  copilotToken?: string;
  clearSonioxKey?: boolean;
  clearAnthropicKey?: boolean;
  clearOpenaiKey?: boolean;
  clearOpenaiSttKey?: boolean;
  clearTranslatorCloudKey?: boolean;
  clearCopilotKey?: boolean;
}

/** Tests the AI notes provider only. */
export interface ConnectionTestRequest {
  aiProvider: AiProviderId;
  anthropicApiKey?: string;
  anthropicBaseUrl?: string;
  anthropicModel?: string;
  anthropicAuthMode?: AnthropicAuthMode;
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  copilotToken?: string;
  copilotModel?: string;
}

export interface CopilotQuota {
  /** Quota type reported by Copilot: premium_interactions, chat, completions… */
  type: string;
  entitlement?: number;
  used?: number;
  remainingPercent?: number;
  unlimited?: boolean;
  resetDate?: string;
}

export interface CopilotStatus {
  runtimeAvailable: boolean;
  authenticated: boolean;
  authSource: 'stored-token' | 'env' | 'copilot-cli' | 'none';
  login?: string;
  authType?: string;
  models?: string[];
  quota?: CopilotQuota[];
  message: string;
}

export interface ConnectionTestResult {
  ai: { ok: boolean; message: string } | null;
}

export interface ModelListRequest {
  provider: AiProviderId;
  baseUrl?: string;
  apiKey?: string;
  authMode?: AnthropicAuthMode;
  /** Unsaved Copilot token from Settings (falls back to stored/env token when omitted). */
  copilotToken?: string;
}

export interface CopilotStatusRequest {
  /** Unsaved Copilot token from Settings (falls back to stored/env token when omitted). */
  token?: string;
}

export interface TranslatorModelsRequest {
  source: TranslatorSource;
  protocol?: TranslatorProtocol;
  baseUrl: string;
  apiKey?: string;
}

export interface TranslatorCloudConfig {
  protocol: TranslatorProtocol;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export interface RealtimeTestRequest {
  realtimeProvider: RealtimeProviderId;
  sonioxApiKey?: string;
  region?: SonioxRegion;
  openaiSttProfile?: OpenAiSttProfile;
  openaiSttBaseUrl?: string;
  openaiSttModel?: string;
  openaiSttApiKey?: string;
  localRuntime?: LocalRuntime;
  localWslDistro?: string;
  localEngineUrl?: string;
  localAsrBackend?: LocalAsrBackend;
  localFasterWhisperModel?: string;
  localQwenModel?: string;
  localAsrDevice?: LocalAsrDevice;
  translatorSource?: TranslatorSource;
  translatorPrompt?: TranslatorPromptProfile;
  translatorLocalBaseUrl?: string;
  translatorLocalModel?: string;
  translatorCloudProtocol?: TranslatorProtocol;
  translatorCloudBaseUrl?: string;
  translatorCloudModel?: string;
  translatorCloudApiKey?: string;
}

export interface RealtimeTestResult {
  realtime: { ok: boolean; message: string };
  translator: { ok: boolean; message: string } | null;
}

// ---------- Local engine / installer ----------

export interface LocalModelSpec {
  /** Preset id hoặc model tự do (HF repo, tên model, tag Ollama, URL, đường dẫn…). */
  kind: 'faster-whisper' | 'qwen3-asr' | 'llama-gguf';
  model: string;
  ggufSource?: TranslatorGgufSource;
  ggufRepo?: string;
  ggufFile?: string;
  ggufUrl?: string;
  ggufPath?: string;
}

export interface LocalInstallRequest {
  component: 'asr' | 'translator' | 'speakers';
  runtime: 'windows' | 'wsl';
  distro?: string;
  backend?: LocalAsrBackend;
  modelSpec?: LocalModelSpec;
  downloadModel?: boolean;
}

export interface LocalUninstallRequest {
  component: 'asr' | 'translator' | 'all';
  runtime: 'windows' | 'wsl';
  distro?: string;
  backend?: LocalAsrBackend;
  purgeModels?: boolean;
}

export interface LocalTaskStart {
  taskId: string;
}

export interface LocalProgressEvent {
  taskId: string;
  line: string;
  stage?: string;
  done: boolean;
  ok?: boolean;
  error?: string;
}

export interface WslDistroInfo {
  name: string;
  isDefault: boolean;
}

export interface LocalComponentState {
  installed: boolean;
  backends?: string[];
  model?: string;
  translatorModel?: string;
  version?: string;
  installedAt?: number;
  engineDir?: string;
  llamaServerPath?: string;
  llamaModelPath?: string;
}

export interface LocalEnvironmentStatus {
  gpu: { name: string; vramMb: number } | null;
  uvAvailable: boolean;
  wslAvailable: boolean;
  wslDistros: WslDistroInfo[];
  windows: {
    asr: LocalComponentState;
    translator: LocalComponentState;
    speakers: LocalComponentState;
  };
  wsl: Record<string, { asr: LocalComponentState; translator: LocalComponentState; speakers: LocalComponentState }>;
  engine: { running: boolean; url: string };
  translatorService: { running: boolean; url: string };
  ollama: { reachable: boolean; models: string[] };
  managedEngineDir: string;
}

// ---------- STT ----------

export interface SttChannelRequest {
  channelId: string;
  channel: TurnChannel;
}

export interface SttStartRequest {
  channels: SttChannelRequest[];
  endpointMode: EndpointMode;
  region: SonioxRegion;
  brief: {
    userName: string;
    counterpartName: string;
    contextText: string;
    glossary: string[];
  };
}

export type SttEvent =
  | { type: 'status'; channelId: string; status: 'connecting' | 'live' | 'reconnecting' | 'closed'; message?: string }
  /** Raw PCM16 16 kHz audio captured by the main process (per-application system capture). */
  | { type: 'audio'; channelId: string; chunk: Uint8Array }
  | { type: 'update'; channelId: string; turn: Turn }
  | { type: 'commit'; channelId: string; turn: Turn }
  | { type: 'error'; channelId: string; message: string; code?: string };

// ---------- Meetings ----------

export interface MeetingSnapshot {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationSec: number;
  turns: Turn[];
  analysis: MeetingAnalysis | null;
  brief: {
    userName: string;
    userRole: string;
    counterpartName: string;
  };
  isDemo: boolean;
}

export interface MeetingSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationSec: number;
  turnCount: number;
  isDemo: boolean;
  summary: string;
}

export interface AppInfo {
  version: string;
  platform: string;
  demoFast: boolean;
  demoSpeed: number | null;
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export type ExportResult = { ok: true; path: string; data: null } | { ok: false; error?: string; canceled?: boolean };
