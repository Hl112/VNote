import type { TurnChannel } from './types';

/** Normalizes a speaker id coming from an ASR engine (number or string) to a trimmed string. */
export function cleanSpeakerId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const id = String(value).trim();
  return id || undefined;
}

/**
 * Display label for a speaker id (shared by Local ASR, Soniox and the renderer):
 * - System channel: "Đối tác", or "Đối tác 1", "Đối tác 2"… when diarization provides an id.
 * - Mic channel: "Bạn" for the main speaker / id 1, "Bạn 2", "Bạn 3"… for other voices at the mic.
 */
export function speakerLabel(channel: TurnChannel, speakerIdInput?: unknown): string {
  const speakerId = cleanSpeakerId(speakerIdInput);
  if (channel === 'mic') {
    if (!speakerId || speakerId === '1') return 'Bạn';
    return `Bạn ${speakerId}`;
  }
  return speakerId ? `Đối tác ${speakerId}` : 'Đối tác';
}
