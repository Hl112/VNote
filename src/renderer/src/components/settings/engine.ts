import { normalizeOpenAiBaseUrl } from '@shared/aiProvider';
import type { GuideEngine } from '@shared/localGuide';

export function isManagedLlamaBaseUrl(baseUrl: string): boolean {
  try {
    const u = new URL(normalizeOpenAiBaseUrl(baseUrl));
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === '8081';
  } catch {
    return false;
  }
}

export function baseUrlPort(baseUrl: string): string {
  try {
    return new URL(normalizeOpenAiBaseUrl(baseUrl)).port;
  } catch {
    return '';
  }
}

export function detectLocalTranslatorEngine(baseUrl: string): GuideEngine {
  const port = baseUrlPort(baseUrl);
  if (port === '11434') return 'ollama';
  if (port === '1234') return 'lm-studio';
  if (port === '8000') return 'vllm';
  if (port === '8081') return 'llama-cpp';
  return 'openai-compatible';
}
