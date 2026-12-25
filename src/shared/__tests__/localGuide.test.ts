import { describe, expect, it } from 'vitest';
import { buildLocalGuide, type GuideEngine } from '../localGuide';

function allText(guide: ReturnType<typeof buildLocalGuide>): string {
  return [
    ...guide.windows.map((b) => b.code),
    ...guide.wsl.map((b) => b.code),
    ...guide.connect.map((c) => `${c.label} ${c.value}`),
    guide.uninstall.windows,
    guide.uninstall.wsl
  ].join('\n');
}

describe('local install/connect guides', () => {
  it('generates Windows + WSL install, run, connect and uninstall steps for faster-whisper custom HF models', () => {
    const guide = buildLocalGuide({ engine: 'faster-whisper', model: 'org/custom-ct2-model', distro: 'Ubuntu' });
    const text = allText(guide);
    expect(guide.title).toContain('faster-whisper');
    expect(text).toContain('install-windows.ps1');
    expect(text).toContain('-Backend faster-whisper -Model "org/custom-ct2-model"');
    expect(text).toContain('install-wsl.sh');
    expect(text).toContain('--backend faster-whisper --model "org/custom-ct2-model"');
    expect(text).toContain('ws://127.0.0.1:8765/ws/transcribe');
    expect(text).toContain('uninstall-windows.ps1');
    expect(text).toContain('uninstall-wsl.sh');
    expect(guide.windows.length).toBeGreaterThanOrEqual(2);
    expect(guide.wsl.length).toBeGreaterThanOrEqual(2);
  });

  it('generates Qwen3-ASR guide mentioning vLLM for WSL and custom checkpoints', () => {
    const guide = buildLocalGuide({ engine: 'qwen3-asr', model: 'someone/Qwen3-ASR-0.6B-finetune' });
    const text = allText(guide);
    expect(text).toContain('-Backend qwen3-asr -Model "someone/Qwen3-ASR-0.6B-finetune"');
    expect(guide.note).toContain('vLLM');
    expect(text).toContain('uninstall-wsl.sh --component asr --backend qwen3-asr --purge-models');
  });

  it('generates llama.cpp (no Ollama) guides for preset, HF, URL and local GGUF sources', () => {
    const preset = buildLocalGuide({ engine: 'llama-cpp', model: 'translategemma' });
    expect(allText(preset)).toContain('-GgufSource hf -GgufRepo "mradermacher/translategemma-12b-it-GGUF"');
    expect(allText(preset)).toContain('http://127.0.0.1:8081/v1');
    expect(allText(preset)).toContain('llama-server');

    const hf = buildLocalGuide({
      engine: 'llama-cpp',
      model: 'translategemma',
      ggufSource: 'hf',
      ggufRepo: 'org/model-GGUF',
      ggufFile: 'model.Q5_K_M.gguf'
    });
    expect(allText(hf)).toContain('-GgufRepo "org/model-GGUF" -GgufFile "model.Q5_K_M.gguf"');
    expect(hf.connect.some((c) => c.value.includes('org/model-GGUF / model.Q5_K_M.gguf'))).toBe(true);

    const url = buildLocalGuide({
      engine: 'llama-cpp',
      model: 'translategemma',
      ggufSource: 'url',
      ggufUrl: 'https://example.com/model.gguf'
    });
    expect(allText(url)).toContain('-GgufSource url -GgufUrl "https://example.com/model.gguf"');
    expect(allText(url)).toContain('--gguf-source url --gguf-url "https://example.com/model.gguf"');

    const file = buildLocalGuide({
      engine: 'llama-cpp',
      model: 'translategemma',
      ggufSource: 'file',
      ggufPath: 'D:\\models\\x.gguf'
    });
    expect(allText(file)).toContain('-GgufSource file -GgufPath "D:\\models\\x.gguf"');
    expect(allText(file)).toContain('--gguf-source file --gguf-path "D:\\models\\x.gguf"');
  });

  it('generates guides for Ollama tags, LM Studio, vLLM and custom OpenAI-compatible servers', () => {
    const ollama = buildLocalGuide({ engine: 'ollama', model: 'qwen3:8b-custom' });
    expect(allText(ollama)).toContain('ollama pull "qwen3:8b-custom"');
    expect(allText(ollama)).toContain('http://localhost:11434/v1');
    expect(ollama.wsl.length).toBeGreaterThan(0);

    const lm = buildLocalGuide({ engine: 'lm-studio', model: 'my-local-model' });
    expect(allText(lm)).toContain('http://localhost:1234/v1');
    expect(lm.connect.some((c) => c.value === 'my-local-model')).toBe(true);

    const vllm = buildLocalGuide({ engine: 'vllm', model: 'Qwen/Qwen3-8B' });
    expect(allText(vllm)).toContain('vllm serve "Qwen/Qwen3-8B"');
    expect(allText(vllm)).toContain('http://localhost:8000/v1');

    const custom = buildLocalGuide({ engine: 'openai-compatible', model: 'custom-model' });
    expect(allText(custom)).toContain('http://localhost:8000/v1/models');
    expect(custom.connect.some((c) => c.value === 'custom-model')).toBe(true);
  });

  it('sanitizes newlines in user-provided model names before placing them in commands', () => {
    const guide = buildLocalGuide({ engine: 'faster-whisper', model: 'bad\nmodel"' });
    const win = guide.windows[0].code;
    expect(win).not.toContain('\nmodel');
    expect(win).toContain('bad model\\"');
  });

  it('produces guides for every supported engine (so every local option has install or connect instructions)', () => {
    const engines: GuideEngine[] = ['faster-whisper', 'qwen3-asr', 'llama-cpp', 'ollama', 'lm-studio', 'vllm', 'openai-compatible'];
    for (const engine of engines) {
      const guide = buildLocalGuide({ engine, model: 'demo-model' });
      expect(guide.windows.length).toBeGreaterThan(0);
      expect(guide.wsl.length).toBeGreaterThan(0);
      expect(guide.connect.length).toBeGreaterThan(0);
      expect(guide.uninstall.windows.length).toBeGreaterThan(0);
      expect(guide.uninstall.wsl.length).toBeGreaterThan(0);
    }
  });
});
