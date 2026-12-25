import type { SettingsPublic } from '@shared/types';

function shortModel(model: string, max = 26): string {
  const trimmed = (model || '').trim();
  if (!trimmed) return '(chưa chọn model)';
  const tail = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed;
  return tail.length > max ? `${tail.slice(0, max - 1)}…` : tail;
}

export function describeRealtime(settings: SettingsPublic): string {
  if (settings.realtimeProvider === 'soniox') return 'Soniox stt-rt-v6 · dịch vi ↔ en';
  const translator =
    settings.translatorSource === 'cloud'
      ? `Cloud (${shortModel(settings.translatorCloudModel)})`
      : `Local (${shortModel(settings.translatorLocalModel)})`;
  if (settings.realtimeProvider === 'openai-stt') {
    return `OpenAI-compatible STT (${shortModel(settings.openaiSttModel)}) · dịch ${translator}`;
  }
  const asr = settings.localAsrBackend === 'qwen3-asr' ? settings.localQwenModel : settings.localFasterWhisperModel;
  const runtime =
    settings.localRuntime === 'external'
      ? 'Engine ngoài'
      : settings.localRuntime === 'wsl'
        ? `WSL ${settings.localWslDistro}`
        : 'Windows';
  const asrLabel = settings.localAsrBackend === 'qwen3-asr' ? `Qwen3-ASR ${shortModel(asr)}` : `faster-whisper ${shortModel(asr)}`;
  return `Local ${runtime} · ${asrLabel} + ${translator}`;
}
