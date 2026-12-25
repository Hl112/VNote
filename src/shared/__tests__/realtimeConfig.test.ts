import { describe, expect, it } from 'vitest';
import {
  isExternalLocalUrl,
  isOfficialOpenAiBaseUrl,
  isOpenAiSttConfigured,
  isRealtimeConfigured,
  isTranslatorConfigured,
  localEngineWsUrl,
  translatorLocalIsLocalHost
} from '../realtimeConfig';
import type { AppPreferences } from '../types';

const prefs: AppPreferences = {
  noteLanguage: 'vi',
  suggestionLanguage: 'vi',
  sayThisLanguage: 'vi',
  autoAnalyze: true,
  analyzeIntervalSec: 30,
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
  anthropicBaseUrl: 'https://api.anthropic.com',
  anthropicModel: 'claude-opus-5-6',
  anthropicJsonMode: 'auto',
  anthropicAuthMode: 'x-api-key',
  openaiBaseUrl: 'https://api.openai.com/v1',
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

const none = { hasSonioxKey: false, hasOpenAiSttKey: false, hasTranslatorCloudKey: false, localEngineReady: false };

describe('realtime readiness helpers', () => {
  it('detects the official OpenAI endpoint and not local/custom ones', () => {
    expect(isOfficialOpenAiBaseUrl('https://api.openai.com/v1')).toBe(true);
    expect(isOfficialOpenAiBaseUrl('https://api.openai.com/v1/')).toBe(true);
    expect(isOfficialOpenAiBaseUrl('http://api.openai.com/v1')).toBe(false);
    expect(isOfficialOpenAiBaseUrl('https://api.openai.com.evil.test/v1')).toBe(false);
    expect(isOfficialOpenAiBaseUrl('http://localhost:8000/v1')).toBe(false);
  });

  it('requires a key for official OpenAI STT but not for compatible local servers', () => {
    expect(isOpenAiSttConfigured(prefs, false)).toBe(false);
    expect(isOpenAiSttConfigured(prefs, true)).toBe(true);
    expect(
      isOpenAiSttConfigured({ openaiSttBaseUrl: 'http://localhost:8000/v1', openaiSttModel: 'whisper-large-v3' }, false)
    ).toBe(true);
    expect(
      isOpenAiSttConfigured({ openaiSttBaseUrl: 'http://localhost:8000/v1', openaiSttModel: '' }, false)
    ).toBe(false);
  });

  it('validates local and cloud translators independently', () => {
    expect(isTranslatorConfigured(prefs, false)).toBe(true);
    expect(isTranslatorConfigured({ ...prefs, translatorLocalBaseUrl: 'nope' }, false)).toBe(false);
    expect(isTranslatorConfigured({ ...prefs, translatorLocalModel: '' }, false)).toBe(false);
    expect(
      isTranslatorConfigured(
        { ...prefs, translatorSource: 'cloud', translatorCloudProtocol: 'openai', translatorCloudModel: 'gpt-4.1-mini' },
        false
      )
    ).toBe(false);
    expect(
      isTranslatorConfigured(
        { ...prefs, translatorSource: 'cloud', translatorCloudProtocol: 'openai', translatorCloudModel: 'gpt-4.1-mini' },
        true
      )
    ).toBe(true);
    expect(
      isTranslatorConfigured(
        {
          ...prefs,
          translatorSource: 'cloud',
          translatorCloudProtocol: 'anthropic',
          translatorCloudBaseUrl: 'https://gateway.example.com',
          translatorCloudModel: 'claude-haiku-4-5'
        },
        false
      )
    ).toBe(true);
  });

  it('combines ASR provider and translator readiness', () => {
    expect(isRealtimeConfigured(prefs, none)).toBe(false);
    expect(isRealtimeConfigured(prefs, { ...none, hasSonioxKey: true })).toBe(true);

    const openai = { ...prefs, realtimeProvider: 'openai-stt' as const };
    expect(isRealtimeConfigured(openai, { ...none, hasOpenAiSttKey: true })).toBe(true);
    expect(isRealtimeConfigured(openai, { ...none, hasOpenAiSttKey: true, hasTranslatorCloudKey: false })).toBe(true);
    expect(
      isRealtimeConfigured(
        { ...openai, translatorSource: 'cloud', translatorCloudModel: 'gpt-4.1-mini' },
        { ...none, hasOpenAiSttKey: true }
      )
    ).toBe(false);
    expect(
      isRealtimeConfigured(
        { ...openai, translatorSource: 'cloud', translatorCloudModel: 'gpt-4.1-mini' },
        { ...none, hasOpenAiSttKey: true, hasTranslatorCloudKey: true }
      )
    ).toBe(true);

    const local = { ...prefs, realtimeProvider: 'local' as const };
    expect(isRealtimeConfigured(local, none)).toBe(false);
    expect(isRealtimeConfigured(local, { ...none, localEngineReady: true })).toBe(true);
  });

  it('handles external local engine URLs and derives managed WS URLs', () => {
    expect(isExternalLocalUrl('ws://127.0.0.1:8765/ws/transcribe')).toBe(true);
    expect(isExternalLocalUrl('wss://engine.example.com/ws')).toBe(true);
    expect(isExternalLocalUrl('http://127.0.0.1:8765')).toBe(false);
    expect(isExternalLocalUrl('')).toBe(false);
    expect(localEngineWsUrl({ localRuntime: 'windows', localEngineUrl: 'ws://x' })).toBe('ws://127.0.0.1:8765/ws/transcribe');
    expect(localEngineWsUrl({ localRuntime: 'external', localEngineUrl: 'ws://x:1/ws' })).toBe('ws://x:1/ws');
    expect(translatorLocalIsLocalHost('http://localhost:11434/v1')).toBe(true);
    expect(translatorLocalIsLocalHost('https://api.openai.com/v1')).toBe(false);
  });
});
