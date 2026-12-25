import { describe, expect, it } from 'vitest';
import {
  FASTER_WHISPER_PRESETS,
  LLAMA_SERVER_ALIAS,
  QWEN_ASR_PRESETS,
  TRANSLATOR_GGUF_PRESETS,
  TRANSLATOR_LOCAL_PRESETS,
  describeGgufSpec,
  estimateAsrVramMb,
  estimateLocalVram,
  estimateTranslatorVramMb,
  ggufSpecFromPreset,
  inferTranslatorPromptProfile,
  presetsForBackend
} from '../localModels';

describe('local model catalog & VRAM estimates', () => {
  it('lists presets for both ASR backends and includes recommended models', () => {
    expect(presetsForBackend('faster-whisper').map((p) => p.model)).toEqual(expect.arrayContaining(['large-v3-turbo', 'large-v3']));
    expect(presetsForBackend('qwen3-asr').map((p) => p.model)).toEqual(
      expect.arrayContaining(['Qwen/Qwen3-ASR-1.7B', 'Qwen/Qwen3-ASR-0.6B'])
    );
    expect(FASTER_WHISPER_PRESETS.some((p) => p.model.includes('PhoWhisper'))).toBe(true);
    expect(QWEN_ASR_PRESETS.every((p) => p.backend === 'qwen3-asr')).toBe(true);
    expect(TRANSLATOR_LOCAL_PRESETS.map((p) => p.model)).toEqual(
      expect.arrayContaining(['translategemma:12b', 'translategemma:4b'])
    );
    expect(TRANSLATOR_GGUF_PRESETS.map((p) => p.id)).toEqual(
      expect.arrayContaining(['translategemma-12b', 'translategemma-4b'])
    );
  });

  it('estimates ASR VRAM for presets and plausible custom names, null for unknown models', () => {
    expect(estimateAsrVramMb('faster-whisper', 'large-v3-turbo')).toBe(2000);
    expect(estimateAsrVramMb('faster-whisper', 'large-v3')).toBe(3500);
    expect(estimateAsrVramMb('faster-whisper', 'org/custom-small-ct2')).toBe(1100);
    expect(estimateAsrVramMb('faster-whisper', 'my-weird-model')).toBeNull();
    expect(estimateAsrVramMb('qwen3-asr', 'Qwen/Qwen3-ASR-1.7B')).toBe(5000);
    expect(estimateAsrVramMb('qwen3-asr', 'Qwen/Qwen3-ASR-0.6B')).toBe(2500);
    expect(estimateAsrVramMb('qwen3-asr', 'someone/qwen3-asr-finetune-1.7b')).toBe(5000);
    expect(estimateAsrVramMb('qwen3-asr', 'custom-unknown')).toBeNull();
  });

  it('estimates translator VRAM and treats cloud as zero', () => {
    expect(estimateTranslatorVramMb('translategemma:12b', false)).toBe(9500);
    expect(estimateTranslatorVramMb('translategemma:4b', false)).toBe(4000);
    expect(estimateTranslatorVramMb('translategemma:27b', false)).toBe(18500);
    expect(estimateTranslatorVramMb('qwen3:8b', false)).toBe(6500);
    expect(estimateTranslatorVramMb('whatever-model', true)).toBe(0);
    expect(estimateTranslatorVramMb('custom-local-model', false)).toBeNull();
  });

  it('estimates full local setups for 16GB and 8GB machines', () => {
    const big = estimateLocalVram({
      asrBackend: 'qwen3-asr',
      asrModel: 'Qwen/Qwen3-ASR-1.7B',
      translatorSource: 'local',
      translatorModel: 'translategemma:12b'
    });
    expect(big.totalMb).toBe(14500);
    expect(big.translatorIsCloud).toBe(false);

    const eight = estimateLocalVram({
      asrBackend: 'faster-whisper',
      asrModel: 'large-v3-turbo',
      translatorSource: 'local',
      translatorModel: 'translategemma:4b'
    });
    expect(eight.totalMb).toBe(6000);

    const escape = estimateLocalVram({
      asrBackend: 'qwen3-asr',
      asrModel: 'Qwen/Qwen3-ASR-1.7B',
      translatorSource: 'cloud',
      translatorModel: 'gpt-4.1-mini'
    });
    expect(escape.translatorMb).toBe(0);
    expect(escape.totalMb).toBe(5000);

    const unknown = estimateLocalVram({
      asrBackend: 'faster-whisper',
      asrModel: 'my-custom-ct2',
      translatorSource: 'local',
      translatorModel: 'translategemma:12b'
    });
    expect(unknown.asrMb).toBeNull();
    expect(unknown.totalMb).toBeNull();
  });

  it('infers the TranslateGemma prompt profile and describes GGUF sources', () => {
    expect(inferTranslatorPromptProfile('translategemma:12b')).toBe('translategemma');
    expect(inferTranslatorPromptProfile('mradermacher/Translate-Gemma-4b')).toBe('translategemma');
    expect(inferTranslatorPromptProfile('qwen3:8b')).toBe('generic');
    expect(inferTranslatorPromptProfile('claude-haiku-4-5')).toBe('generic');

    const preset = TRANSLATOR_GGUF_PRESETS[0];
    expect(ggufSpecFromPreset(preset)).toEqual({
      ggufSource: 'preset',
      ggufRepo: preset.repo,
      ggufFile: preset.file,
      ggufUrl: '',
      ggufPath: '',
      model: LLAMA_SERVER_ALIAS
    });
    expect(describeGgufSpec({ ggufSource: 'url', ggufRepo: '', ggufFile: '', ggufUrl: 'https://x/y.gguf', ggufPath: '' })).toBe(
      'https://x/y.gguf'
    );
    expect(describeGgufSpec({ ggufSource: 'file', ggufRepo: '', ggufFile: '', ggufUrl: '', ggufPath: 'D:\\m\\a.gguf' })).toBe(
      'D:\\m\\a.gguf'
    );
    expect(
      describeGgufSpec({ ggufSource: 'hf', ggufRepo: 'org/repo', ggufFile: 'm.gguf', ggufUrl: '', ggufPath: '' })
    ).toBe('org/repo / m.gguf');
  });
});
