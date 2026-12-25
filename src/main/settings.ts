import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  isAiProviderConfigured,
  isOfficialAnthropicBaseUrl
} from '../shared/aiProvider';
import {
  isOfficialOpenAiBaseUrl,
  isRealtimeConfigured
} from '../shared/realtimeConfig';
import { normalizeLanguageCode } from '../shared/languages';
import type {
  AiProviderId,
  AnthropicAuthMode,
  AnthropicJsonMode,
  AppPreferences,
  AsrLanguageMode,
  EndpointMode,
  LocalAsrBackend,
  LocalAsrDevice,
  LocalQwenRuntime,
  LocalRuntime,
  OpenAiJsonMode,
  OpenAiSttProfile,
  RealtimeProviderId,
  SettingsPatch,
  SettingsPublic,
  SonioxRegion,
  TranslatorGgufSource,
  TranslatorPromptProfile,
  TranslatorProtocol,
  TranslatorSource
} from '../shared/types';
import { isLocalEngineReady } from './localEngine/state';

export type SecretName = 'soniox' | 'anthropic' | 'openai' | 'openaiStt' | 'translatorCloud' | 'copilot';

export const DEFAULT_PREFERENCES: AppPreferences = {
  noteLanguage: 'vi',
  suggestionLanguage: 'vi',
  sayThisLanguage: 'vi',
  autoAnalyze: true,
  analyzeIntervalSec: 20,
  endpointMode: 'balanced',
  captureMic: true,
  captureSystem: true,
  systemAudioSource: 'all',
  systemAudioApp: '',
  micDeviceId: '',
  userName: '',
  userRole: '',
  counterpartName: '',
  contextText: '',
  glossaryText: '',
  sonioxRegion: 'us',
  myLanguage: 'vi',
  counterpartLanguage: 'en',
  asrLanguageMode: 'fixed',
  aiProvider: 'anthropic',
  anthropicBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
  anthropicModel: DEFAULT_ANTHROPIC_MODEL,
  anthropicJsonMode: 'auto',
  anthropicAuthMode: 'x-api-key',
  openaiBaseUrl: DEFAULT_OPENAI_BASE_URL,
  openaiModel: '',
  openaiJsonMode: 'auto',
  copilotModel: 'auto',

  realtimeProvider: 'soniox',
  openaiSttProfile: 'openai',
  openaiSttBaseUrl: 'https://api.openai.com/v1',
  openaiSttModel: 'gpt-live-transcribe',

  localRuntime: 'windows',
  localWslDistro: 'Ubuntu',
  localEngineUrl: 'ws://127.0.0.1:8765/ws/transcribe',
  localAsrBackend: 'faster-whisper',
  localFasterWhisperModel: 'large-v3-turbo',
  localQwenModel: 'Qwen/Qwen3-ASR-1.7B',
  localAsrDevice: 'cuda',
  localQwenRuntime: 'transformers',
  speakerDetection: true,

  translatorSource: 'local',
  translatorPrompt: 'auto',
  partialTranslation: true,
  translatorLocalBaseUrl: 'http://localhost:11434/v1',
  translatorLocalModel: 'translategemma:12b',
  translatorGgufSource: 'preset',
  translatorGgufRepo: 'mradermacher/translategemma-12b-it-GGUF',
  translatorGgufFile: 'translategemma-12b-it.Q4_K_M.gguf',
  translatorGgufUrl: '',
  translatorGgufPath: '',
  translatorCloudProtocol: 'openai',
  translatorCloudBaseUrl: 'https://api.openai.com/v1',
  translatorCloudModel: ''
};

interface StoredSecret {
  enc: boolean;
  value: string;
}

interface StoredFile {
  secrets?: Partial<Record<SecretName, StoredSecret>>;
  prefs?: Partial<AppPreferences>;
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

function readFileSafe(): StoredFile {
  try {
    if (!existsSync(settingsPath())) return {};
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as StoredFile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFileSafe(data: StoredFile): void {
  const target = settingsPath();
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(data, null, 2), 'utf8');
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function sanitizePrefs(raw: Partial<AppPreferences> | undefined): AppPreferences {
  const p = { ...DEFAULT_PREFERENCES, ...(raw ?? {}) } as AppPreferences;
  const noteLanguages = ['vi', 'en', 'both'] as const;
  const rawPrefs = (raw ?? {}) as Partial<AppPreferences>;
  p.noteLanguage = oneOf(p.noteLanguage, noteLanguages, 'vi');
  // Settings saved before per-section languages existed keep their previous single-language behavior.
  p.suggestionLanguage =
    rawPrefs.suggestionLanguage !== undefined
      ? oneOf(rawPrefs.suggestionLanguage, noteLanguages, p.noteLanguage)
      : p.noteLanguage;
  p.sayThisLanguage =
    rawPrefs.sayThisLanguage !== undefined
      ? oneOf(rawPrefs.sayThisLanguage, noteLanguages, p.suggestionLanguage)
      : p.suggestionLanguage;
  p.autoAnalyze = Boolean(p.autoAnalyze);
  p.analyzeIntervalSec = Math.min(120, Math.max(10, Math.round(Number(p.analyzeIntervalSec) || 20)));
  p.endpointMode = oneOf<EndpointMode>(p.endpointMode, ['fast', 'balanced', 'accurate'], 'balanced');
  p.captureMic = Boolean(p.captureMic);
  p.captureSystem = Boolean(p.captureSystem);
  p.systemAudioSource = oneOf(p.systemAudioSource, ['all', 'app'] as const, 'all');
  p.systemAudioApp = String(p.systemAudioApp ?? '').trim().slice(0, 120);
  if (p.systemAudioSource === 'app' && !p.systemAudioApp) p.systemAudioSource = 'all';
  p.micDeviceId = String(p.micDeviceId ?? '');
  p.userName = String(p.userName ?? '').slice(0, 80);
  p.userRole = String(p.userRole ?? '').slice(0, 120);
  p.counterpartName = String(p.counterpartName ?? '').slice(0, 120);
  p.contextText = String(p.contextText ?? '').slice(0, 4000);
  p.glossaryText = String(p.glossaryText ?? '').slice(0, 4000);
  p.sonioxRegion = oneOf<SonioxRegion>(p.sonioxRegion, ['us', 'eu', 'jp', 'in'], 'us');
  p.myLanguage = normalizeLanguageCode(p.myLanguage) || 'vi';
  p.counterpartLanguage = normalizeLanguageCode(p.counterpartLanguage) || 'en';
  if (p.counterpartLanguage === p.myLanguage) p.counterpartLanguage = p.myLanguage === 'en' ? 'vi' : 'en';
  p.asrLanguageMode = oneOf<AsrLanguageMode>(p.asrLanguageMode, ['fixed', 'auto'], 'fixed');

  p.aiProvider = oneOf<AiProviderId>(p.aiProvider, ['anthropic', 'openai', 'copilot'], 'anthropic');
  p.anthropicBaseUrl = String(p.anthropicBaseUrl ?? '').trim().slice(0, 500) || DEFAULT_ANTHROPIC_BASE_URL;
  p.anthropicModel = String(p.anthropicModel ?? '').trim().slice(0, 200) || DEFAULT_ANTHROPIC_MODEL;
  p.anthropicJsonMode = oneOf<AnthropicJsonMode>(p.anthropicJsonMode, ['auto', 'json_schema', 'none'], 'auto');
  p.anthropicAuthMode = oneOf<AnthropicAuthMode>(p.anthropicAuthMode, ['x-api-key', 'bearer'], 'x-api-key');
  p.openaiBaseUrl = String(p.openaiBaseUrl ?? '').trim().slice(0, 500) || DEFAULT_OPENAI_BASE_URL;
  p.openaiModel = String(p.openaiModel ?? '').trim().slice(0, 200);
  p.openaiJsonMode = oneOf<OpenAiJsonMode>(p.openaiJsonMode, ['auto', 'json_schema', 'json_object', 'none'], 'auto');
  p.copilotModel = String(p.copilotModel ?? '').trim().slice(0, 200) || 'auto';

  // Realtime provider
  p.realtimeProvider = oneOf<RealtimeProviderId>(p.realtimeProvider, ['soniox', 'openai-stt', 'local'], 'soniox');
  p.openaiSttProfile = oneOf<OpenAiSttProfile>(p.openaiSttProfile, ['openai', 'openai-compatible'], 'openai');
  p.openaiSttBaseUrl = String(p.openaiSttBaseUrl ?? '').trim().slice(0, 500) || 'https://api.openai.com/v1';
  p.openaiSttModel = String(p.openaiSttModel ?? '').trim().slice(0, 200) || 'gpt-live-transcribe';

  p.localRuntime = oneOf<LocalRuntime>(p.localRuntime, ['windows', 'wsl', 'external'], 'windows');
  p.localWslDistro = String(p.localWslDistro ?? '').trim().slice(0, 80) || 'Ubuntu';
  p.localEngineUrl = String(p.localEngineUrl ?? '').trim().slice(0, 300) || 'ws://127.0.0.1:8765/ws/transcribe';
  p.localAsrBackend = oneOf<LocalAsrBackend>(p.localAsrBackend, ['faster-whisper', 'qwen3-asr'], 'faster-whisper');
  p.localFasterWhisperModel = String(p.localFasterWhisperModel ?? '').trim().slice(0, 300) || 'large-v3-turbo';
  p.localQwenModel = String(p.localQwenModel ?? '').trim().slice(0, 300) || 'Qwen/Qwen3-ASR-1.7B';
  p.localAsrDevice = oneOf<LocalAsrDevice>(p.localAsrDevice, ['cuda', 'cpu'], 'cuda');
  p.localQwenRuntime = oneOf<LocalQwenRuntime>(p.localQwenRuntime, ['transformers', 'vllm'], 'transformers');
  p.speakerDetection = p.speakerDetection !== false;

  // Translator
  p.translatorSource = oneOf<TranslatorSource>(p.translatorSource, ['local', 'cloud'], 'local');
  p.translatorPrompt = oneOf<TranslatorPromptProfile>(p.translatorPrompt, ['auto', 'translategemma', 'generic'], 'auto');
  p.partialTranslation = Boolean(p.partialTranslation);
  p.translatorLocalBaseUrl = String(p.translatorLocalBaseUrl ?? '').trim().slice(0, 500) || 'http://localhost:11434/v1';
  p.translatorLocalModel = String(p.translatorLocalModel ?? '').trim().slice(0, 300) || 'translategemma:12b';
  p.translatorGgufSource = oneOf<TranslatorGgufSource>(p.translatorGgufSource, ['preset', 'hf', 'url', 'file'], 'preset');
  p.translatorGgufRepo = String(p.translatorGgufRepo ?? '').trim().slice(0, 300);
  p.translatorGgufFile = String(p.translatorGgufFile ?? '').trim().slice(0, 300);
  p.translatorGgufUrl = String(p.translatorGgufUrl ?? '').trim().slice(0, 1000);
  p.translatorGgufPath = String(p.translatorGgufPath ?? '').trim().slice(0, 1000);
  p.translatorCloudProtocol = oneOf<TranslatorProtocol>(p.translatorCloudProtocol, ['openai', 'anthropic'], 'openai');
  p.translatorCloudBaseUrl = String(p.translatorCloudBaseUrl ?? '').trim().slice(0, 500) || 'https://api.openai.com/v1';
  p.translatorCloudModel = String(p.translatorCloudModel ?? '').trim().slice(0, 200);
  return p;
}

export function loadPrefs(): AppPreferences {
  return sanitizePrefs(readFileSafe().prefs);
}

export function savePrefs(patch: Partial<AppPreferences>): AppPreferences {
  const data = readFileSafe();
  const merged = { ...sanitizePrefs(data.prefs), ...patch };
  const next = sanitizePrefs(merged);
  data.prefs = next;
  writeFileSafe(data);
  return next;
}

function encryptSecret(plain: string): StoredSecret {
  if (safeStorage.isEncryptionAvailable()) {
    return { enc: true, value: safeStorage.encryptString(plain).toString('base64') };
  }
  return { enc: false, value: plain };
}

export function decryptSecret(secret: StoredSecret | undefined): string | null {
  if (!secret || typeof secret.value !== 'string' || secret.value.length === 0) return null;
  if (!secret.enc) return secret.value;
  try {
    return safeStorage.decryptString(Buffer.from(secret.value, 'base64'));
  } catch {
    return null;
  }
}

export function setStoredSecret(name: SecretName, plain: string): void {
  const data = readFileSafe();
  data.secrets = data.secrets ?? {};
  data.secrets[name] = encryptSecret(plain);
  writeFileSafe(data);
}

export function clearStoredSecret(name: SecretName): void {
  const data = readFileSafe();
  if (data.secrets) {
    delete data.secrets[name];
    writeFileSafe(data);
  }
}

interface KeyHint {
  hint: string;
  source: 'settings' | 'env' | null;
}

function hintFor(secret: StoredSecret | undefined, envNames: string[]): KeyHint {
  const stored = decryptSecret(secret);
  if (stored) {
    const tail = stored.length > 4 ? stored.slice(-4) : stored;
    return { hint: `••••${tail}`, source: 'settings' };
  }
  for (const envName of envNames) {
    if (process.env[envName]) return { hint: envName, source: 'env' };
  }
  return { hint: '', source: null };
}

function anthropicHintFor(secret: StoredSecret | undefined, prefs: AppPreferences): KeyHint {
  const official = isOfficialAnthropicBaseUrl(prefs.anthropicBaseUrl);
  return hintFor(secret, official ? ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] : ['ANTHROPIC_API_KEY']);
}

function openAiSttEnvNames(prefs: AppPreferences): string[] {
  return isOfficialOpenAiBaseUrl(prefs.openaiSttBaseUrl) ? ['OPENAI_STT_API_KEY', 'OPENAI_API_KEY'] : ['OPENAI_STT_API_KEY'];
}

export const COPILOT_TOKEN_ENV_NAMES = ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'] as const;

export interface CopilotTokenInfo {
  token: string | null;
  source: 'stored' | 'env' | null;
  envName?: string;
}

export function getCopilotTokenInfo(): CopilotTokenInfo {
  const stored = decryptSecret(readFileSafe().secrets?.copilot);
  if (stored) return { token: stored, source: 'stored' };
  for (const name of COPILOT_TOKEN_ENV_NAMES) {
    const value = process.env[name]?.trim();
    if (value) return { token: value, source: 'env', envName: name };
  }
  return { token: null, source: null };
}

export function getCopilotToken(): string | null {
  return getCopilotTokenInfo().token;
}

function translatorCloudEnvNames(prefs: AppPreferences): string[] {
  if (prefs.translatorCloudProtocol === 'anthropic') {
    return isOfficialAnthropicBaseUrl(prefs.translatorCloudBaseUrl)
      ? ['TRANSLATOR_CLOUD_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
      : ['TRANSLATOR_CLOUD_API_KEY', 'ANTHROPIC_API_KEY'];
  }
  return isOfficialOpenAiBaseUrl(prefs.translatorCloudBaseUrl)
    ? ['TRANSLATOR_CLOUD_API_KEY', 'OPENAI_API_KEY']
    : ['TRANSLATOR_CLOUD_API_KEY'];
}

export function getPublicSettings(): SettingsPublic {
  const data = readFileSafe();
  const prefs = sanitizePrefs(data.prefs);
  const soniox = hintFor(data.secrets?.soniox, ['SONIOX_API_KEY']);
  const anthropic = anthropicHintFor(data.secrets?.anthropic, prefs);
  const openai = hintFor(data.secrets?.openai, ['OPENAI_API_KEY']);
  const copilot = hintFor(data.secrets?.copilot, [...COPILOT_TOKEN_ENV_NAMES]);
  const openaiStt = hintFor(data.secrets?.openaiStt, openAiSttEnvNames(prefs));
  const translatorCloud = hintFor(data.secrets?.translatorCloud, translatorCloudEnvNames(prefs));

  const hasAiConfig = isAiProviderConfigured(prefs, anthropic.source !== null);
  const hasRealtimeConfig = isRealtimeConfigured(prefs, {
    hasSonioxKey: soniox.source !== null,
    hasOpenAiSttKey: openaiStt.source !== null,
    hasTranslatorCloudKey: translatorCloud.source !== null,
    localEngineReady: isLocalEngineReady(prefs.localRuntime, prefs.localWslDistro, prefs.localEngineUrl)
  });

  return {
    ...prefs,
    hasSonioxKey: soniox.source !== null,
    sonioxKeySource: soniox.source,
    sonioxKeyHint: soniox.hint,
    hasAnthropicKey: anthropic.source !== null,
    anthropicKeySource: anthropic.source,
    anthropicKeyHint: anthropic.hint,
    hasOpenAiKey: openai.source !== null,
    openaiKeySource: openai.source,
    openaiKeyHint: openai.hint,
    hasCopilotToken: copilot.source !== null,
    copilotTokenSource: copilot.source,
    copilotTokenHint: copilot.hint,
    hasOpenAiSttKey: openaiStt.source !== null,
    openaiSttKeySource: openaiStt.source,
    openaiSttKeyHint: openaiStt.hint,
    hasTranslatorCloudKey: translatorCloud.source !== null,
    translatorCloudKeySource: translatorCloud.source,
    translatorCloudKeyHint: translatorCloud.hint,
    hasAiConfig,
    hasRealtimeConfig
  };
}

const PREF_KEYS: (keyof AppPreferences)[] = [
  'noteLanguage',
  'suggestionLanguage',
  'sayThisLanguage',
  'autoAnalyze',
  'analyzeIntervalSec',
  'endpointMode',
  'captureMic',
  'captureSystem',
  'systemAudioSource',
  'systemAudioApp',
  'micDeviceId',
  'userName',
  'userRole',
  'counterpartName',
  'contextText',
  'glossaryText',
  'sonioxRegion',
  'myLanguage',
  'counterpartLanguage',
  'asrLanguageMode',
  'aiProvider',
  'anthropicBaseUrl',
  'anthropicModel',
  'anthropicJsonMode',
  'anthropicAuthMode',
  'openaiBaseUrl',
  'openaiModel',
  'openaiJsonMode',
  'copilotModel',
  'realtimeProvider',
  'openaiSttProfile',
  'openaiSttBaseUrl',
  'openaiSttModel',
  'localRuntime',
  'localWslDistro',
  'localEngineUrl',
  'localAsrBackend',
  'localFasterWhisperModel',
  'localQwenModel',
  'localAsrDevice',
  'localQwenRuntime',
  'speakerDetection',
  'translatorSource',
  'translatorPrompt',
  'partialTranslation',
  'translatorLocalBaseUrl',
  'translatorLocalModel',
  'translatorGgufSource',
  'translatorGgufRepo',
  'translatorGgufFile',
  'translatorGgufUrl',
  'translatorGgufPath',
  'translatorCloudProtocol',
  'translatorCloudBaseUrl',
  'translatorCloudModel'
];

const SECRET_PATCH_KEYS: { clear?: keyof SettingsPatch; set?: keyof SettingsPatch; name: SecretName }[] = [
  { clear: 'clearSonioxKey', set: 'sonioxApiKey', name: 'soniox' },
  { clear: 'clearAnthropicKey', set: 'anthropicApiKey', name: 'anthropic' },
  { clear: 'clearOpenaiKey', set: 'openaiApiKey', name: 'openai' },
  { clear: 'clearOpenaiSttKey', set: 'openaiSttApiKey', name: 'openaiStt' },
  { clear: 'clearTranslatorCloudKey', set: 'translatorCloudApiKey', name: 'translatorCloud' },
  { clear: 'clearCopilotKey', set: 'copilotToken', name: 'copilot' }
];

export function applySettingsPatch(patch: SettingsPatch): SettingsPublic {
  const prefsPatch: Partial<AppPreferences> = {};
  for (const key of PREF_KEYS) {
    if (key in patch && patch[key] !== undefined) {
      (prefsPatch as Record<string, unknown>)[key] = patch[key];
    }
  }
  if (Object.keys(prefsPatch).length > 0) savePrefs(prefsPatch);

  for (const item of SECRET_PATCH_KEYS) {
    if (item.clear && patch[item.clear]) clearStoredSecret(item.name);
    const value = item.set ? String(patch[item.set] ?? '').trim() : '';
    if (value) setStoredSecret(item.name, value);
  }
  return getPublicSettings();
}

export function getSonioxKey(): string | null {
  const stored = decryptSecret(readFileSafe().secrets?.soniox);
  if (stored) return stored;
  return process.env.SONIOX_API_KEY?.trim() || null;
}

export function getStoredAnthropicKey(): string | null {
  return decryptSecret(readFileSafe().secrets?.anthropic);
}

/** Key for a custom Anthropic-compatible endpoint: stored key, then ANTHROPIC_API_KEY (never AUTH_TOKEN). */
export function getAnthropicCustomKey(): string | null {
  const stored = getStoredAnthropicKey();
  if (stored) return stored;
  return process.env.ANTHROPIC_API_KEY?.trim() || null;
}

export function getStoredOpenAiKey(): string | null {
  return decryptSecret(readFileSafe().secrets?.openai);
}

/** Key for OpenAI-compatible AI notes endpoints: stored key, then OPENAI_API_KEY. */
export function getOpenAiKey(): string | null {
  const stored = getStoredOpenAiKey();
  if (stored) return stored;
  return process.env.OPENAI_API_KEY?.trim() || null;
}

/** Official Anthropic credential availability (SDK chain: stored key or env API key / auth token). */
export function hasAnthropicCredentials(): boolean {
  return Boolean(getStoredAnthropicKey() || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function getOpenAiSttKey(prefs = loadPrefs()): string | null {
  const stored = decryptSecret(readFileSafe().secrets?.openaiStt);
  if (stored) return stored;
  for (const name of openAiSttEnvNames(prefs)) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

export function getTranslatorCloudKey(prefs = loadPrefs()): string | null {
  const stored = decryptSecret(readFileSafe().secrets?.translatorCloud);
  if (stored) return stored;
  for (const name of translatorCloudEnvNames(prefs)) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}
