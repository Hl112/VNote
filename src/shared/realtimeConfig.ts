import {
  isHttpUrl,
  isLocalEndpoint,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from './aiProvider';
import type { AppPreferences, LocalRuntime } from './types';

export function isOfficialOpenAiBaseUrl(input: string | null | undefined): boolean {
  const base = normalizeOpenAiBaseUrl(input);
  try {
    const url = new URL(base);
    const portOk = url.port === '' || url.port === '443';
    const pathOk = url.pathname === '' || url.pathname === '/v1' || url.pathname === '/v1/';
    return url.protocol === 'https:' && url.hostname.toLowerCase() === 'api.openai.com' && portOk && pathOk;
  } catch {
    return false;
  }
}

export function isOpenAiSttConfigured(
  prefs: Pick<AppPreferences, 'openaiSttBaseUrl' | 'openaiSttModel'>,
  hasKey: boolean
): boolean {
  const base = normalizeOpenAiBaseUrl(prefs.openaiSttBaseUrl);
  if (!isHttpUrl(base) || !prefs.openaiSttModel.trim()) return false;
  if (isOfficialOpenAiBaseUrl(base)) return hasKey;
  // Custom OpenAI-compatible servers (Speaches, whisper-server on LAN...) may be keyless.
  return true;
}

export function isTranslatorConfigured(
  prefs: Pick<
    AppPreferences,
    | 'translatorSource'
    | 'translatorLocalBaseUrl'
    | 'translatorLocalModel'
    | 'translatorCloudProtocol'
    | 'translatorCloudBaseUrl'
    | 'translatorCloudModel'
  >,
  hasCloudKey: boolean
): boolean {
  if (prefs.translatorSource === 'local') {
    return (
      isHttpUrl(normalizeOpenAiBaseUrl(prefs.translatorLocalBaseUrl)) && prefs.translatorLocalModel.trim().length > 0
    );
  }
  if (prefs.translatorCloudProtocol === 'anthropic') {
    const base = normalizeAnthropicBaseUrl(prefs.translatorCloudBaseUrl);
    if (!isHttpUrl(base) || !prefs.translatorCloudModel.trim()) return false;
    return isOfficialAnthropicBaseUrl(base) ? hasCloudKey : true;
  }
  const base = normalizeOpenAiBaseUrl(prefs.translatorCloudBaseUrl);
  if (!isHttpUrl(base) || !prefs.translatorCloudModel.trim()) return false;
  return isOfficialOpenAiBaseUrl(base) ? hasCloudKey : true;
}

export interface RealtimeReadiness {
  hasSonioxKey: boolean;
  hasOpenAiSttKey: boolean;
  hasTranslatorCloudKey: boolean;
  /** External engine URL valid, or managed engine installed for the selected runtime/distro. */
  localEngineReady: boolean;
}

export function isRealtimeConfigured(
  prefs: Pick<
    AppPreferences,
    | 'realtimeProvider'
    | 'openaiSttBaseUrl'
    | 'openaiSttModel'
    | 'translatorSource'
    | 'translatorLocalBaseUrl'
    | 'translatorLocalModel'
    | 'translatorCloudProtocol'
    | 'translatorCloudBaseUrl'
    | 'translatorCloudModel'
  >,
  r: RealtimeReadiness
): boolean {
  if (prefs.realtimeProvider === 'soniox') return r.hasSonioxKey;
  if (prefs.realtimeProvider === 'openai-stt') {
    return isOpenAiSttConfigured(prefs, r.hasOpenAiSttKey) && isTranslatorConfigured(prefs, r.hasTranslatorCloudKey);
  }
  return r.localEngineReady && isTranslatorConfigured(prefs, r.hasTranslatorCloudKey);
}

export function isExternalLocalUrl(url: string | null | undefined): boolean {
  const value = String(url ?? '').trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
  } catch {
    return false;
  }
}

export function localEngineWsUrl(prefs: Pick<AppPreferences, 'localRuntime' | 'localEngineUrl'>): string {
  if (prefs.localRuntime === 'external') return prefs.localEngineUrl.trim();
  return 'ws://127.0.0.1:8765/ws/transcribe';
}

export function translatorLocalIsLocalHost(baseUrl: string): boolean {
  return isLocalEndpoint(normalizeOpenAiBaseUrl(baseUrl));
}

export type { LocalRuntime };
