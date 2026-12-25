import type {
  LocalAsrBackend,
  TranslatorGgufSource,
  TranslatorSource
} from './types';

export interface AsrModelPreset {
  id: string;
  label: string;
  backend: LocalAsrBackend;
  model: string;
  vramMb: number | null;
  downloadMb: number;
  note: string;
  multilingual: boolean;
}

export const FASTER_WHISPER_PRESETS: AsrModelPreset[] = [
  {
    id: 'large-v3-turbo',
    label: 'large-v3-turbo (khuyến nghị)',
    backend: 'faster-whisper',
    model: 'large-v3-turbo',
    vramMb: 2000,
    downloadMb: 1600,
    note: 'Cân bằng tốc độ/độ chính xác, chạy tốt trên Windows + CUDA.',
    multilingual: true
  },
  {
    id: 'large-v3',
    label: 'large-v3',
    backend: 'faster-whisper',
    model: 'large-v3',
    vramMb: 3500,
    downloadMb: 3100,
    note: 'Chính xác hơn turbo một chút, chậm hơn.',
    multilingual: true
  },
  {
    id: 'phowhisper-medium-ct2',
    label: 'PhoWhisper medium (CT2, tiếng Việt)',
    backend: 'faster-whisper',
    model: 'mad1999/pho-whisper-medium-ct2',
    vramMb: 2200,
    downloadMb: 1600,
    note: 'Tối ưu tiếng Việt; tiếng Anh có thể kém hơn large-v3-turbo.',
    multilingual: false
  },
  {
    id: 'phowhisper-large-ct2',
    label: 'PhoWhisper large (CT2, tiếng Việt)',
    backend: 'faster-whisper',
    model: 'kiendt/PhoWhisper-large-ct2',
    vramMb: 3600,
    downloadMb: 3100,
    note: 'Tối ưu tiếng Việt; tiếng Anh có thể kém hơn large-v3-turbo.',
    multilingual: false
  }
];

export const QWEN_ASR_PRESETS: AsrModelPreset[] = [
  {
    id: 'qwen3-asr-1.7b',
    label: 'Qwen3-ASR 1.7B (khuyến nghị)',
    backend: 'qwen3-asr',
    model: 'Qwen/Qwen3-ASR-1.7B',
    vramMb: 5000,
    downloadMb: 4200,
    note: 'Chính xác tiếng Việt cao; streaming thật khi chạy vLLM trong WSL.',
    multilingual: true
  },
  {
    id: 'qwen3-asr-0.6b',
    label: 'Qwen3-ASR 0.6B',
    backend: 'qwen3-asr',
    model: 'Qwen/Qwen3-ASR-0.6B',
    vramMb: 2500,
    downloadMb: 1700,
    note: 'Nhẹ và nhanh hơn, phù hợp GPU 8GB.',
    multilingual: true
  }
];

export interface TranslatorLocalPreset {
  id: string;
  label: string;
  model: string;
  vramMb: number | null;
  downloadMb: number;
  note: string;
}

export const TRANSLATOR_LOCAL_PRESETS: TranslatorLocalPreset[] = [
  {
    id: 'translategemma-12b',
    label: 'TranslateGemma 12B (khuyến nghị cho ≥12GB)',
    model: 'translategemma:12b',
    vramMb: 9500,
    downloadMb: 8100,
    note: 'Chất lượng dịch cao, chuyên biệt 55 ngôn ngữ gồm Việt–Anh.'
  },
  {
    id: 'translategemma-4b',
    label: 'TranslateGemma 4B (cho GPU 8GB)',
    model: 'translategemma:4b',
    vramMb: 4000,
    downloadMb: 3300,
    note: 'Nhẹ, nhanh; phù hợp khi VRAM hạn chế.'
  },
  {
    id: 'translategemma-27b',
    label: 'TranslateGemma 27B',
    model: 'translategemma:27b',
    vramMb: 18500,
    downloadMb: 17000,
    note: 'Chất lượng cao nhất nhưng cần GPU ≥20GB VRAM.'
  },
  {
    id: 'qwen3-8b',
    label: 'Qwen3 8B (dịch tổng quát)',
    model: 'qwen3:8b',
    vramMb: 6500,
    downloadMb: 5200,
    note: 'Dùng prompt dịch tổng quát; linh hoạt cho nhiều việc.'
  }
];

export interface GgufPreset {
  id: string;
  label: string;
  repo: string;
  file: string;
  vramMb: number | null;
  downloadMb: number;
  note: string;
}

export const TRANSLATOR_GGUF_PRESETS: GgufPreset[] = [
  {
    id: 'translategemma-12b',
    label: 'TranslateGemma 12B · Q4_K_M (~7.3GB)',
    repo: 'mradermacher/translategemma-12b-it-GGUF',
    file: 'translategemma-12b-it.Q4_K_M.gguf',
    vramMb: 9500,
    downloadMb: 7300,
    note: 'Khuyến nghị cho GPU ≥12GB.'
  },
  {
    id: 'translategemma-4b',
    label: 'TranslateGemma 4B · Q4_K_M (~2.5GB)',
    repo: 'mradermacher/translategemma-4b-it-GGUF',
    file: 'translategemma-4b-it.Q4_K_M.gguf',
    vramMb: 4000,
    downloadMb: 2490,
    note: 'Phù hợp GPU 8GB.'
  },
  {
    id: 'translategemma-27b',
    label: 'TranslateGemma 27B · Q4_K_M (~16GB)',
    repo: 'mradermacher/translategemma-27b-it-GGUF',
    file: 'translategemma-27b-it.Q4_K_M.gguf',
    vramMb: 18500,
    downloadMb: 16000,
    note: 'Cần GPU ≥20GB VRAM.'
  }
];

export function presetsForBackend(backend: LocalAsrBackend): AsrModelPreset[] {
  return backend === 'qwen3-asr' ? QWEN_ASR_PRESETS : FASTER_WHISPER_PRESETS;
}

export function inferTranslatorPromptProfile(model: string): 'translategemma' | 'generic' {
  return /translategemma|translate[-_ ]?gemma/i.test(model) ? 'translategemma' : 'generic';
}

export function estimateAsrVramMb(backend: LocalAsrBackend, model: string): number | null {
  const m = (model || '').toLowerCase();
  if (backend === 'qwen3-asr') {
    if (m.includes('0.6b')) return 2500;
    if (m.includes('1.7b')) return 5000;
    if (m.includes('qwen3-asr') || m.includes('qwen-asr')) return 5000;
    return null;
  }
  if (m.includes('phowhisper')) return 3500;
  if (m.includes('turbo')) return 2000;
  if (m.includes('large-v3') || m.includes('large-v2') || m.includes('large')) return 3500;
  if (m.includes('medium')) return 2200;
  if (m.includes('small')) return 1100;
  if (m.includes('base')) return 800;
  if (m.includes('tiny')) return 600;
  if (m === 'large-v3-turbo') return 2000;
  return null;
}

export function estimateTranslatorVramMb(model: string, isCloud: boolean): number | null {
  if (isCloud) return 0;
  const m = (model || '').toLowerCase();
  if (!m) return null;
  if (/translategemma|translate[-_ ]?gemma/.test(m)) {
    if (m.includes('27b')) return 18500;
    if (m.includes('12b')) return 9500;
    if (m.includes('4b')) return 4000;
    return null;
  }
  if (/qwen3/.test(m)) {
    if (/32b/.test(m)) return 21000;
    if (/14b/.test(m)) return 10000;
    if (/8b|9b/.test(m)) return 6500;
    if (/4b/.test(m)) return 4000;
    if (/1\.7b|0\.6b/.test(m)) return 2000;
    return null;
  }
  if (/gemma\s*-?\s*3/.test(m)) {
    if (m.includes('27b')) return 18500;
    if (m.includes('12b')) return 9000;
    if (/4b|2b|1b/.test(m)) return 4000;
    return null;
  }
  if (/27b|32b/.test(m)) return 19000;
  if (/12b|13b|14b/.test(m)) return 9500;
  if (/7b|8b|9b/.test(m)) return 6000;
  if (/3b|4b/.test(m)) return 4000;
  if (/1b|2b/.test(m)) return 2000;
  return null;
}

export interface LocalVramEstimate {
  asrMb: number | null;
  translatorMb: number | null;
  totalMb: number | null;
  translatorIsCloud: boolean;
}

export function estimateLocalVram(input: {
  asrBackend: LocalAsrBackend;
  asrModel: string;
  translatorSource: TranslatorSource;
  translatorModel: string;
}): LocalVramEstimate {
  const asrMb = estimateAsrVramMb(input.asrBackend, input.asrModel);
  const translatorIsCloud = input.translatorSource === 'cloud';
  const translatorMb = estimateTranslatorVramMb(input.translatorModel, translatorIsCloud);
  const totalMb = asrMb !== null && translatorMb !== null ? asrMb + translatorMb : null;
  return { asrMb, translatorMb, totalMb, translatorIsCloud };
}

export interface GgufModelSpec {
  ggufSource: TranslatorGgufSource;
  ggufRepo: string;
  ggufFile: string;
  ggufUrl: string;
  ggufPath: string;
  /** Model alias used by llama-server and the translator config. */
  model: string;
}

export const LLAMA_SERVER_ALIAS = 'translategemma';
export const LLAMA_SERVER_PORT = 8081;

export function ggufSpecFromPreset(preset: GgufPreset): GgufModelSpec {
  return {
    ggufSource: 'preset',
    ggufRepo: preset.repo,
    ggufFile: preset.file,
    ggufUrl: '',
    ggufPath: '',
    model: LLAMA_SERVER_ALIAS
  };
}

export function describeGgufSpec(spec: Pick<GgufModelSpec, 'ggufSource' | 'ggufRepo' | 'ggufFile' | 'ggufUrl' | 'ggufPath'>): string {
  if (spec.ggufSource === 'url') return spec.ggufUrl || '(chưa nhập URL)';
  if (spec.ggufSource === 'file') return spec.ggufPath || '(chưa nhập đường dẫn)';
  const repo = spec.ggufRepo || '(chưa nhập repo)';
  const file = spec.ggufFile || '(chưa nhập file)';
  return `${repo} / ${file}`;
}
