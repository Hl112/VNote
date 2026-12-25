import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  isAiProviderConfigured,
  isHttpUrl,
  isLocalEndpoint,
  isOfficialAnthropicBaseUrl,
  normalizeAnthropicBaseUrl,
  normalizeOpenAiBaseUrl
} from '../aiProvider';

const basePrefs = {
  aiProvider: 'anthropic' as const,
  anthropicBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
  anthropicModel: DEFAULT_ANTHROPIC_MODEL,
  openaiBaseUrl: DEFAULT_OPENAI_BASE_URL,
  openaiModel: ''
};

describe('aiProvider helpers', () => {
  it('normalizes Anthropic base URLs and strips the /v1 suffix the SDK adds itself', () => {
    expect(normalizeAnthropicBaseUrl('')).toBe(DEFAULT_ANTHROPIC_BASE_URL);
    expect(normalizeAnthropicBaseUrl('https://api.anthropic.com/')).toBe('https://api.anthropic.com');
    expect(normalizeAnthropicBaseUrl('https://api.anthropic.com/v1/')).toBe('https://api.anthropic.com');
    expect(normalizeAnthropicBaseUrl('https://gateway.example.com/anthropic/v1/')).toBe('https://gateway.example.com/anthropic');
    expect(normalizeAnthropicBaseUrl('http://localhost:4000/')).toBe('http://localhost:4000');
  });

  it('normalizes OpenAI-compatible base URLs (keeps /v1, removes trailing slashes)', () => {
    expect(normalizeOpenAiBaseUrl(' https://api.openai.com/v1/ ')).toBe('https://api.openai.com/v1');
    expect(normalizeOpenAiBaseUrl('http://localhost:11434/v1///')).toBe('http://localhost:11434/v1');
    expect(normalizeOpenAiBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai/')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai'
    );
    expect(normalizeOpenAiBaseUrl('')).toBe('');
  });

  it('detects the official Anthropic endpoint only for https://api.anthropic.com', () => {
    expect(isOfficialAnthropicBaseUrl('https://api.anthropic.com')).toBe(true);
    expect(isOfficialAnthropicBaseUrl('https://api.anthropic.com/')).toBe(true);
    expect(isOfficialAnthropicBaseUrl('https://api.anthropic.com/v1')).toBe(true);
    expect(isOfficialAnthropicBaseUrl('http://api.anthropic.com')).toBe(false);
    expect(isOfficialAnthropicBaseUrl('https://api.anthropic.com:8443')).toBe(false);
    expect(isOfficialAnthropicBaseUrl('https://gateway.example.com')).toBe(false);
    expect(isOfficialAnthropicBaseUrl('')).toBe(true); // empty means default official URL
    expect(isOfficialAnthropicBaseUrl('not a url')).toBe(false);
  });

  it('validates http(s) URLs and local endpoints', () => {
    expect(isHttpUrl('https://api.openai.com/v1')).toBe(true);
    expect(isHttpUrl('http://localhost:11434/v1')).toBe(true);
    expect(isHttpUrl('ftp://example.com')).toBe(false);
    expect(isHttpUrl('not-a-url')).toBe(false);
    expect(isHttpUrl('')).toBe(false);
    expect(isLocalEndpoint('http://localhost:1234/v1')).toBe(true);
    expect(isLocalEndpoint('http://127.0.0.1:11434/v1')).toBe(true);
    expect(isLocalEndpoint('http://[::1]:8000/v1')).toBe(true);
    expect(isLocalEndpoint('https://api.openai.com/v1')).toBe(false);
  });

  it('decides readiness per provider (official needs a key, custom/OpenAI only need URL + model)', () => {
    // Anthropic official: key required
    expect(isAiProviderConfigured(basePrefs, false)).toBe(false);
    expect(isAiProviderConfigured(basePrefs, true)).toBe(true);
    // Missing model
    expect(isAiProviderConfigured({ ...basePrefs, anthropicModel: '  ' }, true)).toBe(false);
    // Anthropic custom endpoint: keyless allowed
    const customAnthropic = { ...basePrefs, anthropicBaseUrl: 'http://localhost:4000', anthropicModel: 'my-model' };
    expect(isAiProviderConfigured(customAnthropic, false)).toBe(true);
    expect(isAiProviderConfigured({ ...customAnthropic, anthropicBaseUrl: 'bad-url' }, false)).toBe(false);
    expect(isAiProviderConfigured({ ...customAnthropic, anthropicModel: '' }, false)).toBe(false);
    // OpenAI-compatible: URL + model, keyless allowed
    const openai = { ...basePrefs, aiProvider: 'openai' as const, openaiBaseUrl: 'http://localhost:11434/v1', openaiModel: 'llama3.2' };
    expect(isAiProviderConfigured(openai, false)).toBe(true);
    expect(isAiProviderConfigured({ ...openai, openaiModel: '' }, true)).toBe(false);
    expect(isAiProviderConfigured({ ...openai, openaiBaseUrl: 'nope' }, true)).toBe(false);
  });
});
