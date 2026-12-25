import type { AiProviderId, AppPreferences } from './types';

export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-6';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

/** The Anthropic SDK appends `/v1/messages`, so `/v1` (and trailing slashes) are stripped from the base. */
export function normalizeAnthropicBaseUrl(input: string | null | undefined): string {
  const raw = String(input ?? '').trim();
  if (!raw) return DEFAULT_ANTHROPIC_BASE_URL;
  let value = raw.replace(/\/+$/, '');
  value = value.replace(/\/v1$/i, '');
  value = value.replace(/\/+$/, '');
  return value;
}

/** The OpenAI SDK appends `/chat/completions`, so the base URL normally ends with `/v1`. */
export function normalizeOpenAiBaseUrl(input: string | null | undefined): string {
  return String(input ?? '')
    .trim()
    .replace(/\/+$/, '');
}

export function isHttpUrl(input: string | null | undefined): boolean {
  const value = String(input ?? '').trim();
  if (!value) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/**
 * Official Anthropic endpoint detection uses only the configured base URL (never env vars),
 * so native Claude features are only enabled for the real Anthropic API.
 */
export function isOfficialAnthropicBaseUrl(input: string | null | undefined): boolean {
  const base = normalizeAnthropicBaseUrl(input);
  try {
    const url = new URL(base);
    const portOk = url.port === '' || url.port === '443';
    const pathOk = url.pathname === '' || url.pathname === '/';
    return url.protocol === 'https:' && url.hostname.toLowerCase() === 'api.anthropic.com' && portOk && pathOk;
  } catch {
    return false;
  }
}

export function isLocalEndpoint(input: string | null | undefined): boolean {
  try {
    const host = new URL(String(input ?? '').trim()).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.local');
  } catch {
    return false;
  }
}

interface ProviderReadinessInput
  extends Pick<
    AppPreferences,
    'aiProvider' | 'anthropicBaseUrl' | 'anthropicModel' | 'openaiBaseUrl' | 'openaiModel'
  > {
  copilotModel?: string;
}

/**
 * A provider is usable when:
 * - Anthropic official endpoint: an Anthropic key is available;
 * - Anthropic custom endpoint or OpenAI-compatible: a valid base URL and a model are set
 *   (the API key is optional for local/proxied endpoints without authentication).
 */
export function isAiProviderConfigured(prefs: ProviderReadinessInput, hasAnthropicKey: boolean): boolean {
  if (prefs.aiProvider === 'copilot') {
    // Authentication (stored token / Copilot CLI login / env) is verified against the runtime at call time.
    return String(prefs.copilotModel ?? '').trim().length > 0;
  }
  if (prefs.aiProvider === 'openai') {
    return isHttpUrl(normalizeOpenAiBaseUrl(prefs.openaiBaseUrl)) && prefs.openaiModel.trim().length > 0;
  }
  const base = normalizeAnthropicBaseUrl(prefs.anthropicBaseUrl);
  if (!isHttpUrl(base) || !prefs.anthropicModel.trim()) return false;
  if (isOfficialAnthropicBaseUrl(base)) return hasAnthropicKey;
  return true;
}

export function aiProviderLabel(provider: AiProviderId): string {
  if (provider === 'anthropic') return 'Anthropic-compatible';
  if (provider === 'copilot') return 'GitHub Copilot (SDK)';
  return 'OpenAI-compatible';
}
