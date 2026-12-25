import type { SttEvent, Turn, TurnChannel } from '../../shared/types';
import {
  detectSourceLang,
  expectedSourceLang,
  normalizeLang,
  normalizePair,
  resolveTargetLang,
  type LanguagePair
} from './language';
import type { TranslatorClient } from './translatorClient';
import { cleanSpeakerId, speakerLabel } from '../../shared/speakers';

interface TurnState {
  id: string;
  original: string;
  translation: string;
  sourceLang: string | null;
  /** Speaker id from the ASR engine's diarization (1-based for Local ASR, provider id for Soniox). */
  speakerId?: string;
  startedAt: number;
  endedAt?: number;
  finalText?: string;
  lastTranslatedText?: string;
  partialInFlight: boolean;
  partialTimer: NodeJS.Timeout | null;
  hintLang?: string;
}

export interface TranslationPipelineOptions {
  channelId: string;
  channel: TurnChannel;
  provider: 'openai-stt' | 'local';
  translator: TranslatorClient;
  partialTranslation: boolean;
  /** Language spoken by the user (mic) / target for the counterpart channel. Defaults to 'vi'. */
  myLanguage?: string;
  /** Language spoken by the counterpart (system) / target for the mic channel. Defaults to 'en'. */
  counterpartLanguage?: string;
  emit: (event: SttEvent) => void;
  partialIntervalMs?: number;
  stopTimeoutMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

function shortEpoch(): string {
  return Math.random().toString(36).slice(2, 7);
}

/**
 * Turns ASR partial/final text into `Turn` updates/commits, translating with a shared
 * TranslatorClient (local or cloud). Used by both OpenAI-compatible STT and Local ASR.
 */
export class TranslationPipeline {
  private readonly partialIntervalMs: number;
  private readonly stopTimeoutMs: number;
  private readonly now: () => number;
  private readonly pair: LanguagePair;
  private readonly epoch = shortEpoch();
  private seq = 0;
  private current: TurnState | null = null;
  private finalQueue: Promise<void> = Promise.resolve();
  private pendingFinals = 0;
  private lastPartialTranslateAt = 0;
  private stopped = false;

  constructor(private readonly opts: TranslationPipelineOptions) {
    this.partialIntervalMs = opts.partialIntervalMs ?? 1200;
    this.stopTimeoutMs = opts.stopTimeoutMs ?? 5000;
    this.now = opts.now ?? Date.now;
    this.pair = normalizePair({ myLanguage: opts.myLanguage, counterpartLanguage: opts.counterpartLanguage });
  }

  get channelId(): string {
    return this.opts.channelId;
  }

  private nextId(): string {
    this.seq += 1;
    return `${this.opts.channelId}-${this.opts.provider}-${this.epoch}-${this.seq}`;
  }

  private resolveLang(state: TurnState, text: string, language?: string): string {
    const hint = normalizeLang(language);
    if (hint !== 'other') {
      state.hintLang = hint;
      state.sourceLang = hint;
      return hint;
    }
    if (!state.sourceLang || state.sourceLang === 'other') {
      state.sourceLang = detectSourceLang(text, expectedSourceLang(this.opts.channel, this.pair));
    }
    return state.sourceLang;
  }

  private targetFor(state: TurnState): string {
    return resolveTargetLang(state.sourceLang, this.opts.channel, this.pair);
  }

  private createState(text: string, language?: string, speakerId?: string): TurnState {
    const state: TurnState = {
      id: this.nextId(),
      original: text,
      translation: '',
      sourceLang: null,
      speakerId: cleanSpeakerId(speakerId),
      startedAt: this.now(),
      partialInFlight: false,
      partialTimer: null
    };
    this.resolveLang(state, text, language);
    return state;
  }

  private toTurn(state: TurnState, status: 'partial' | 'final'): Turn {
    const sourceLang = state.sourceLang ?? expectedSourceLang(this.opts.channel, this.pair);
    return {
      id: state.id,
      channelId: this.opts.channelId,
      channel: this.opts.channel,
      speaker: speakerLabel(this.opts.channel, state.speakerId),
      ...(state.speakerId ? { speakerId: state.speakerId } : {}),
      sourceLang,
      targetLang: resolveTargetLang(sourceLang, this.opts.channel, this.pair),
      original: state.original.trim(),
      translation: state.translation.trim(),
      startedAt: state.startedAt,
      endedAt: status === 'final' ? (state.endedAt ?? this.now()) : undefined,
      status
    };
  }

  private clearPartialTimer(state: TurnState): void {
    if (state.partialTimer) {
      clearTimeout(state.partialTimer);
      state.partialTimer = null;
    }
  }

  private schedulePartial(state: TurnState, delayMs: number): void {
    if (this.stopped || state.finalText !== undefined || state.partialTimer) return;
    state.partialTimer = setTimeout(() => {
      state.partialTimer = null;
      void this.translatePartial(state);
    }, Math.max(0, delayMs));
  }

  private maybeTranslatePartial(state: TurnState): void {
    if (!this.opts.partialTranslation || this.stopped) return;
    if (state.finalText !== undefined || state !== this.current) return;
    const text = state.original.trim();
    if (text.length < 8 || text === state.lastTranslatedText) return;
    if (state.partialInFlight || this.pendingFinals > 0) {
      this.schedulePartial(state, Math.min(this.partialIntervalMs, 350));
      return;
    }
    const since = this.now() - this.lastPartialTranslateAt;
    if (since >= this.partialIntervalMs) {
      void this.translatePartial(state);
    } else {
      this.schedulePartial(state, this.partialIntervalMs - since);
    }
  }

  private async translatePartial(state: TurnState): Promise<void> {
    if (this.stopped || state !== this.current || state.finalText !== undefined || state.partialInFlight) return;
    const text = state.original.trim();
    if (text.length < 8 || text === state.lastTranslatedText) return;
    if (this.pendingFinals > 0) {
      this.schedulePartial(state, 300);
      return;
    }
    const sourceLang = state.sourceLang ?? detectSourceLang(text, expectedSourceLang(this.opts.channel, this.pair));
    const targetLang = resolveTargetLang(sourceLang, this.opts.channel, this.pair);
    state.partialInFlight = true;
    this.lastPartialTranslateAt = this.now();
    try {
      const out = await this.opts.translator.translate(text, sourceLang, targetLang);
      state.partialInFlight = false;
      if (this.stopped || state !== this.current || state.finalText !== undefined) return;
      if (state.original.trim() !== text) {
        // Stale partial translation: discard and let the newest hypothesis be translated.
        this.maybeTranslatePartial(state);
        return;
      }
      state.translation = out.trim();
      state.lastTranslatedText = text;
      this.opts.emit({ type: 'update', channelId: this.opts.channelId, turn: this.toTurn(state, 'partial') });
    } catch {
      state.partialInFlight = false;
      // Partial translation failures are non-fatal; the final translation will report errors.
    }
  }

  onPartial(text: string, language?: string, speakerId?: string): void {
    if (this.stopped) return;
    const clean = String(text ?? '');
    if (!clean.trim()) return;
    const speaker = cleanSpeakerId(speakerId);
    if (!this.current) {
      this.current = this.createState(clean, language, speaker);
    } else {
      this.current.original = clean;
      this.resolveLang(this.current, clean, language);
      if (speaker) this.current.speakerId = speaker;
    }
    const state = this.current;
    this.opts.emit({ type: 'update', channelId: this.opts.channelId, turn: this.toTurn(state, 'partial') });
    this.maybeTranslatePartial(state);
  }

  onFinal(text: string, language?: string, speakerId?: string): void {
    if (this.stopped) return;
    const clean = String(text ?? '').trim();
    const speaker = cleanSpeakerId(speakerId);
    const state = this.current ?? (clean ? this.createState(clean, language, speaker) : null);
    if (!state) return;
    this.current = null;
    this.clearPartialTimer(state);
    state.original = clean || state.original;
    if (speaker) state.speakerId = speaker;
    this.resolveLang(state, state.original, language);
    state.finalText = state.original;
    state.endedAt = this.now();
    if (!state.original) return;

    // Show the finalized text immediately while the translation is being produced.
    this.opts.emit({ type: 'update', channelId: this.opts.channelId, turn: this.toTurn(state, 'partial') });

    // Reuse an exact partial translation when available.
    if (state.translation && state.lastTranslatedText === state.original) {
      this.opts.emit({ type: 'commit', channelId: this.opts.channelId, turn: this.toTurn(state, 'final') });
      return;
    }

    const sourceLang = state.sourceLang ?? detectSourceLang(state.original, expectedSourceLang(this.opts.channel, this.pair));
    const targetLang = resolveTargetLang(sourceLang, this.opts.channel, this.pair);
    const finalText = state.original;
    this.pendingFinals += 1;
    this.finalQueue = this.finalQueue
      .then(async () => {
        try {
          const translated = await this.opts.translator.translate(finalText, sourceLang, targetLang);
          state.translation = translated.trim();
          state.lastTranslatedText = finalText;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Không dịch được câu vừa xong.';
          this.opts.emit({ type: 'error', channelId: this.opts.channelId, message });
        }
        if (!this.stopped) {
          this.opts.emit({ type: 'commit', channelId: this.opts.channelId, turn: this.toTurn(state, 'final') });
        }
        this.pendingFinals = Math.max(0, this.pendingFinals - 1);
      })
      .catch(() => {
        this.pendingFinals = Math.max(0, this.pendingFinals - 1);
      });
  }

  /** Translates a final text directly (used when an ASR server emits completed without partials). */
  onError(message: string): void {
    if (this.stopped) return;
    this.opts.emit({ type: 'error', channelId: this.opts.channelId, message });
  }

  /** Drops an unfinished partial turn (e.g. after a reconnect). */
  dropPartial(): void {
    if (this.current) {
      this.clearPartialTimer(this.current);
      this.current = null;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.current) {
      this.clearPartialTimer(this.current);
      this.current = null;
    }
    await Promise.race([
      this.finalQueue,
      new Promise<void>((resolve) => setTimeout(resolve, this.stopTimeoutMs))
    ]);
  }
}
