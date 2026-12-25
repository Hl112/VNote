import type { EndpointMode } from '../../shared/types';
import { pcm16Rms } from './pcm';

export interface EndpointDetectorOptions {
  silenceMs: number;
  minSpeechMs?: number;
  onThreshold?: number;
  offThreshold?: number;
  maxSpeechMs?: number;
  sampleRate?: number;
}

export interface EndpointStep {
  speechStarted: boolean;
  endpoint: boolean;
  speechMs: number;
}

export function endpointSilenceMs(mode: EndpointMode): number {
  if (mode === 'fast') return 450;
  if (mode === 'accurate') return 950;
  return 650;
}

/**
 * Lightweight RMS/energy endpoint detector used when the STT server expects manual commits
 * (OpenAI Realtime `gpt-live-transcribe` transcription sessions do not provide server VAD).
 */
export class EndpointDetector {
  private readonly sampleRate: number;
  private readonly silenceMs: number;
  private readonly minSpeechMs: number;
  private readonly onThreshold: number;
  private readonly offThreshold: number;
  private readonly maxSpeechMs: number;
  private speaking = false;
  private speechMs = 0;
  private silentMs = 0;
  private onsetFrames = 0;

  constructor(opts: EndpointDetectorOptions) {
    this.sampleRate = opts.sampleRate ?? 16000;
    this.silenceMs = opts.silenceMs;
    this.minSpeechMs = opts.minSpeechMs ?? 250;
    this.onThreshold = opts.onThreshold ?? 0.018;
    this.offThreshold = opts.offThreshold ?? 0.009;
    this.maxSpeechMs = opts.maxSpeechMs ?? 14000;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  reset(): void {
    this.speaking = false;
    this.speechMs = 0;
    this.silentMs = 0;
    this.onsetFrames = 0;
  }

  process(chunk: Uint8Array): EndpointStep {
    const samples = Math.floor(chunk.byteLength / 2);
    const frameMs = (samples / this.sampleRate) * 1000;
    const rms = pcm16Rms(chunk);

    if (!this.speaking) {
      if (rms >= this.onThreshold) {
        this.onsetFrames += 1;
        if (this.onsetFrames >= 2) {
          this.speaking = true;
          this.speechMs = 0;
          this.silentMs = 0;
          this.onsetFrames = 0;
          return { speechStarted: true, endpoint: false, speechMs: 0 };
        }
      } else {
        this.onsetFrames = 0;
      }
      return { speechStarted: false, endpoint: false, speechMs: 0 };
    }

    this.speechMs += frameMs;
    if (rms < this.offThreshold) this.silentMs += frameMs;
    else this.silentMs = 0;

    const silentEnough = this.silentMs >= this.silenceMs && this.speechMs >= this.minSpeechMs;
    const tooLong = this.speechMs >= this.maxSpeechMs;
    if (silentEnough || tooLong) {
      const speechMs = this.speechMs;
      this.speaking = false;
      this.speechMs = 0;
      this.silentMs = 0;
      this.onsetFrames = 0;
      return { speechStarted: false, endpoint: true, speechMs };
    }
    return { speechStarted: false, endpoint: false, speechMs: this.speechMs };
  }
}
