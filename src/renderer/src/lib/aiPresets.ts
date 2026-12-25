import { LLAMA_SERVER_ALIAS } from '@shared/localModels';
import type { GuideEngine } from '@shared/localGuide';
import type { OpenAiSttProfile, TranslatorProtocol } from '@shared/types';

export interface AiPreset {
  id: string;
  label: string;
  /** Base URL điền vào form (có thể sửa tiếp). Rỗng nghĩa là giữ nguyên/không áp dụng. */
  baseUrl: string;
  /** Gợi ý model (placeholder). Với Anthropic official, đây cũng là model mặc định được điền. */
  modelHint: string;
  /** true: bấm preset sẽ điền luôn model (dùng cho preset Anthropic chính thức). */
  setModel?: boolean;
}

export const ANTHROPIC_PRESETS: AiPreset[] = [
  {
    id: 'anthropic',
    label: 'Anthropic (chính thức)',
    baseUrl: 'https://api.anthropic.com',
    modelHint: 'claude-opus-5-6',
    setModel: true
  },
  {
    id: 'litellm',
    label: 'LiteLLM proxy (local)',
    baseUrl: 'http://localhost:4000',
    modelHint: 'tên-model-trong-proxy'
  }
];

export const OPENAI_PRESETS: AiPreset[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelHint: 'gpt-4.1-mini' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', modelHint: 'openai/gpt-4o-mini' },
  { id: 'ollama', label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', modelHint: 'llama3.2' },
  { id: 'lmstudio', label: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1', modelHint: 'tên-model-đang-load' },
  { id: 'vllm', label: 'vLLM (local)', baseUrl: 'http://localhost:8000/v1', modelHint: 'tên-model-đang-serve' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelHint: 'deepseek-chat' },
  {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelHint: 'gemini-2.5-flash'
  },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', modelHint: 'llama-3.3-70b-versatile' },
  { id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1', modelHint: 'grok-3-mini' },
  {
    id: 'qwen',
    label: 'Qwen (DashScope quốc tế)',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    modelHint: 'qwen-plus',
    setModel: true
  },
  {
    id: 'qwen-cn',
    label: 'Qwen (DashScope Trung Quốc)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelHint: 'qwen-plus',
    setModel: true
  }
];

// ---------- Translator (cloud) ----------

export interface TranslatorCloudPreset extends AiPreset {
  protocol: TranslatorProtocol;
}

export const TRANSLATOR_CLOUD_OPENAI_PRESETS: TranslatorCloudPreset[] = OPENAI_PRESETS.filter(
  (p) => !['ollama', 'lmstudio', 'vllm'].includes(p.id)
).map((p) => ({
  ...p,
  protocol: 'openai' as const,
  // Qwen-MT is Alibaba's dedicated translation model on the same OpenAI-compatible endpoint.
  ...(p.id === 'qwen' || p.id === 'qwen-cn' ? { modelHint: 'qwen-mt-plus', setModel: true } : {})
}));

export const TRANSLATOR_CLOUD_ANTHROPIC_PRESETS: TranslatorCloudPreset[] = ANTHROPIC_PRESETS.map((p) => ({
  ...p,
  protocol: 'anthropic' as const
}));

export function translatorCloudPresets(protocol: TranslatorProtocol): TranslatorCloudPreset[] {
  return protocol === 'anthropic' ? TRANSLATOR_CLOUD_ANTHROPIC_PRESETS : TRANSLATOR_CLOUD_OPENAI_PRESETS;
}

// ---------- Translator (local engines, all OpenAI-compatible) ----------

export interface TranslatorEnginePreset {
  id: 'ollama' | 'llama-cpp' | 'lm-studio' | 'vllm';
  label: string;
  baseUrl: string;
  /** Model name to apply when the engine requires a fixed alias. */
  model?: string;
  engine: GuideEngine;
  note: string;
}

export const TRANSLATOR_LOCAL_ENGINES: TranslatorEnginePreset[] = [
  {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    engine: 'ollama',
    note: 'Nếu đã cài Ollama; VNote có thể gọi /api/pull để tải model.'
  },
  {
    id: 'llama-cpp',
    label: 'llama.cpp (VNote quản lý)',
    baseUrl: 'http://127.0.0.1:8081/v1',
    model: LLAMA_SERVER_ALIAS,
    engine: 'llama-cpp',
    note: 'Không cần Ollama: VNote tải llama.cpp CUDA + GGUF và tự chạy server.'
  },
  {
    id: 'lm-studio',
    label: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    engine: 'lm-studio',
    note: 'Bật Local Server trong LM Studio rồi dùng model đang load.'
  },
  {
    id: 'vllm',
    label: 'vLLM (WSL)',
    baseUrl: 'http://localhost:8000/v1',
    engine: 'vllm',
    note: 'Chạy vllm serve trong WSL2 (hoặc server tương thích).'
  }
];

// ---------- OpenAI-compatible STT ----------

export interface OpenAiSttPreset {
  id: string;
  label: string;
  baseUrl: string;
  profile: OpenAiSttProfile;
  model: string;
  note: string;
}

export const OPENAI_STT_PRESETS: OpenAiSttPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI (chính thức)',
    baseUrl: 'https://api.openai.com/v1',
    profile: 'openai',
    model: 'gpt-live-transcribe',
    note: 'Realtime transcription qua WebSocket, cần API key OpenAI.'
  },
  {
    id: 'speaches',
    label: 'Speaches (local)',
    baseUrl: 'http://localhost:8000/v1',
    profile: 'openai-compatible',
    model: 'Systran/faster-whisper-large-v3',
    note: 'Server Speaches/Whisper-server tương thích OpenAI, thường không cần khóa.'
  }
];

export const OPENAI_STT_MODELS: { model: string; note: string; deprecated?: boolean }[] = [
  { model: 'gpt-live-transcribe', note: 'Khuyến nghị cho OpenAI Realtime; độ trễ thấp.' },
  { model: 'gpt-4o-transcribe', note: 'Đã deprecated — OpenAI sẽ tắt ngày 26/02/2027.', deprecated: true },
  { model: 'whisper-1', note: 'Model cũ, hỗ trợ rộng.' }
];
