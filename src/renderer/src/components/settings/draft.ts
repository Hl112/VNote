import type { AppPreferences, SettingsPatch, SettingsPublic } from '@shared/types';

export const APP_PREF_KEYS: (keyof AppPreferences)[] = [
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

export interface SettingsDraft extends AppPreferences {
  sonioxKey: string;
  anthropicKey: string;
  openaiKey: string;
  openaiSttKey: string;
  translatorCloudKey: string;
  copilotToken: string;
  clearSoniox: boolean;
  clearAnthropic: boolean;
  clearOpenai: boolean;
  clearOpenaiStt: boolean;
  clearTranslatorCloud: boolean;
  clearCopilot: boolean;
}

export type DraftKey = keyof SettingsDraft;
export type SetDraftField = <K extends DraftKey>(key: K, value: SettingsDraft[K]) => void;

export function draftFromSettings(settings: SettingsPublic): SettingsDraft {
  const draft = {} as Record<string, unknown>;
  for (const key of APP_PREF_KEYS) {
    draft[key] = settings[key];
  }
  return {
    ...(draft as unknown as AppPreferences),
    sonioxKey: '',
    anthropicKey: '',
    openaiKey: '',
    openaiSttKey: '',
    translatorCloudKey: '',
    copilotToken: '',
    clearSoniox: false,
    clearAnthropic: false,
    clearOpenai: false,
    clearOpenaiStt: false,
    clearTranslatorCloud: false,
    clearCopilot: false
  };
}

export function patchFromDraft(draft: SettingsDraft): SettingsPatch {
  const patch: SettingsPatch = {};
  for (const key of APP_PREF_KEYS) {
    (patch as Record<string, unknown>)[key] = draft[key];
  }
  if (draft.sonioxKey.trim()) patch.sonioxApiKey = draft.sonioxKey.trim();
  if (draft.anthropicKey.trim()) patch.anthropicApiKey = draft.anthropicKey.trim();
  if (draft.openaiKey.trim()) patch.openaiApiKey = draft.openaiKey.trim();
  if (draft.openaiSttKey.trim()) patch.openaiSttApiKey = draft.openaiSttKey.trim();
  if (draft.translatorCloudKey.trim()) patch.translatorCloudApiKey = draft.translatorCloudKey.trim();
  if (draft.copilotToken.trim()) patch.copilotToken = draft.copilotToken.trim();
  if (draft.clearSoniox) patch.clearSonioxKey = true;
  if (draft.clearAnthropic) patch.clearAnthropicKey = true;
  if (draft.clearOpenai) patch.clearOpenaiKey = true;
  if (draft.clearOpenaiStt) patch.clearOpenaiSttKey = true;
  if (draft.clearTranslatorCloud) patch.clearTranslatorCloudKey = true;
  if (draft.clearCopilot) patch.clearCopilotKey = true;
  return patch;
}
