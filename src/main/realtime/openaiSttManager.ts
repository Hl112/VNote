import WebSocket from 'ws';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { normalizeOpenAiBaseUrl } from '../../shared/aiProvider';
import type {
  AsrLanguageMode,
  EndpointMode,
  OpenAiSttProfile,
  SttEvent,
  TurnChannel
} from '../../shared/types';
import { normalizePair } from './language';
import { EndpointDetector, endpointSilenceMs } from './endpointDetector';
import { concatBytes, Pcm16Resampler } from './pcm';
import { TranslationPipeline } from './translationPipeline';
import type { TranslatorClient } from './translatorClient';

const APPEND_BATCH_BYTES = 4800; // 100 ms of 24 kHz PCM16

export class OpenAiSttError extends Error {
  code?: string | number;
  constructor(message: string, code?: string | number) {
    super(message);
    this.name = 'OpenAiSttError';
    this.code = code;
  }
}

export function buildOpenAiSttUrl(profile: OpenAiSttProfile, baseUrl: string, model: string): string {
  const base = normalizeOpenAiBaseUrl(baseUrl);
  const url = new URL(base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  let pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname.endsWith('/realtime')) pathname = `${pathname}/realtime`;
  url.pathname = pathname;
  const params = new URLSearchParams();
  params.set('intent', 'transcription');
  if (profile === 'openai-compatible') params.set('model', model);
  url.search = params.toString();
  return url.toString();
}

export function delayForEndpointMode(mode: EndpointMode): 'minimal' | 'low' | 'medium' {
  if (mode === 'fast') return 'minimal';
  if (mode === 'accurate') return 'medium';
  return 'low';
}

function friendlyHttp(status: number): string {
  if (status === 401) return 'Khóa OpenAI STT không hợp lệ hoặc đã hết hạn (HTTP 401). Kiểm tra lại trong Cài đặt.';
  if (status === 403) return 'Khóa OpenAI STT không có quyền dùng endpoint/model này (HTTP 403).';
  if (status === 404) return 'Không tìm thấy endpoint hoặc model STT (HTTP 404). Kiểm tra Base URL và tên model.';
  if (status === 429) return 'OpenAI STT đang giới hạn tần suất (HTTP 429). Thử lại sau ít giây.';
  return `Không kết nối được tới OpenAI-compatible STT (HTTP ${status}).`;
}

function friendlyNetwork(err: NodeJS.ErrnoException): string {
  const code = err.code ?? '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Không phân giải được tên miền của OpenAI-compatible STT. Kiểm tra mạng.';
  if (code === 'ECONNREFUSED') return 'Server OpenAI-compatible STT từ chối kết nối. Kiểm tra server local đã chạy chưa và Base URL.';
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return 'Hết thời gian kết nối tới OpenAI-compatible STT.';
  return `Lỗi kết nối OpenAI-compatible STT${code ? ` (${code})` : ''}.`;
}

export interface OpenAiSttSessionOptions {
  channelId: string;
  channel: TurnChannel;
  profile: OpenAiSttProfile;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  /** Languages to hint to OpenAI Realtime transcription (e.g. ['vi', 'zh']). */
  languageHints?: string[];
  endpointMode: EndpointMode;
  glossary: string[];
  contextText: string;
  pipeline: TranslationPipeline;
  emit: (event: SttEvent) => void;
}

export class OpenAiSttSession {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly resampler = new Pcm16Resampler(16000, 24000);
  private readonly detector: EndpointDetector | null;
  private appendChunks: Uint8Array[] = [];
  private appendBytes = 0;
  private sentAudio = false;
  private active = true;
  private everOpened = false;
  private closing = false;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedEmitted = false;
  private itemDeltas = new Map<string, string>();
  private pendingCommits = 0;

  constructor(private readonly opts: OpenAiSttSessionOptions) {
    this.url = buildOpenAiSttUrl(opts.profile, opts.baseUrl, opts.model);
    this.detector =
      opts.profile === 'openai'
        ? new EndpointDetector({ silenceMs: endpointSilenceMs(opts.endpointMode), minSpeechMs: 250, maxSpeechMs: 14000 })
        : null;
  }

  get channelId(): string {
    return this.opts.channelId;
  }

  connect(): Promise<void> {
    return this.openSocket();
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.opts.apiKey?.trim()) headers.Authorization = `Bearer ${this.opts.apiKey.trim()}`;
    return headers;
  }

  private openSocket(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(this.url, { headers: this.buildHeaders(), handshakeTimeout: 12000 });
      } catch (err) {
        reject(new OpenAiSttError(friendlyNetwork(err as NodeJS.ErrnoException)));
        return;
      }
      this.ws = ws;

      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.everOpened = true;
        this.reconnectAttempts = 0;
        this.pendingCommits = 0;
        this.itemDeltas.clear();
        this.sendSessionUpdate();
        settled = true;
        this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'live' });
        resolve();
      });

      ws.on('message', (data) => {
        if (this.ws !== ws) return;
        this.handleMessage(data.toString());
      });

      ws.on('unexpected-response', (_req: ClientRequest, res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        res.resume();
        if (!settled) {
          settled = true;
          reject(new OpenAiSttError(friendlyHttp(status), status));
        }
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      });

      ws.on('error', (err: NodeJS.ErrnoException) => {
        if (!settled) {
          settled = true;
          reject(new OpenAiSttError(friendlyNetwork(err), err.code));
        }
      });

      ws.on('close', () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!settled) {
          settled = true;
          reject(new OpenAiSttError('Kết nối OpenAI-compatible STT đã đóng trước khi sẵn sàng.'));
          return;
        }
        if (this.closing || !this.active) return;
        if (!this.everOpened) return;
        this.scheduleReconnect();
      });
    });
  }

  private scheduleReconnect(): void {
    if (!this.active || this.closing) return;
    if (this.reconnectAttempts >= 2) {
      this.opts.emit({
        type: 'error',
        channelId: this.opts.channelId,
        message: 'Mất kết nối tới OpenAI-compatible STT và không thể kết nối lại. Hãy dừng rồi bắt đầu lại cuộc họp.',
        code: 'reconnect_failed'
      });
      this.emitClosed();
      return;
    }
    this.reconnectAttempts += 1;
    this.opts.pipeline.dropPartial();
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'reconnecting', message: 'Đang kết nối lại…' });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.active) return;
      this.openSocket().catch(() => {
        if (this.active && !this.ws && !this.reconnectTimer) this.scheduleReconnect();
      });
    }, 900 * this.reconnectAttempts);
  }

  private emitClosed(): void {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'closed' });
  }

  private sendJson(payload: Record<string, unknown>): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // close handler will reconnect
    }
  }

  private sendSessionUpdate(): void {
    const { profile, model, endpointMode, glossary, contextText } = this.opts;
    if (profile === 'openai-compatible') {
      // Speaches/legacy OpenAI Realtime transcription: model is in the URL; a flat session.update is accepted.
      this.sendJson({
        type: 'session.update',
        session: { input_audio_transcription: { model } }
      });
      return;
    }
    const transcription: Record<string, unknown> = {
      model,
      languages: this.opts.languageHints && this.opts.languageHints.length > 0 ? this.opts.languageHints : ['vi', 'en'],
      delay: delayForEndpointMode(endpointMode)
    };
    const prompt = contextText.trim();
    if (prompt) transcription.prompt = prompt.slice(0, 900);
    const keywords = glossary
      .map((k) => k.replace(/[<>\r\n]/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 60);
    if (keywords.length > 0) transcription.keywords = keywords;
    this.sendJson({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: 24000 },
            transcription,
            turn_detection: null
          }
        }
      }
    });
  }

  private handleMessage(text: string): void {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(ev.type ?? '');
    switch (type) {
      case 'conversation.item.input_audio_transcription.delta': {
        const id = String(ev.item_id ?? 'current');
        const delta = ev.delta;
        const transcript = ev.transcript;
        let next: string;
        if (typeof delta === 'string') {
          next = (this.itemDeltas.get(id) ?? '') + delta;
        } else if (typeof transcript === 'string') {
          next = transcript;
        } else {
          return;
        }
        this.itemDeltas.set(id, next);
        this.opts.pipeline.onPartial(next);
        return;
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const id = String(ev.item_id ?? 'current');
        const transcript =
          typeof ev.transcript === 'string' && ev.transcript.trim()
            ? ev.transcript
            : (this.itemDeltas.get(id) ?? '');
        this.itemDeltas.delete(id);
        this.pendingCommits = Math.max(0, this.pendingCommits - 1);
        const languages = Array.isArray(ev.languages) ? (ev.languages as Array<{ code?: string }>) : [];
        const lang = languages[0]?.code;
        this.opts.pipeline.onFinal(transcript, lang);
        return;
      }
      case 'conversation.item.input_audio_transcription.failed': {
        this.pendingCommits = Math.max(0, this.pendingCommits - 1);
        const errObj = (ev.error ?? {}) as { message?: string };
        this.opts.pipeline.dropPartial();
        this.opts.emit({
          type: 'error',
          channelId: this.opts.channelId,
          message: `Nhận dạng giọng nói thất bại: ${errObj.message || 'không rõ nguyên nhân'}`
        });
        return;
      }
      case 'input_audio_buffer.committed': {
        return;
      }
      case 'error': {
        const errObj = (ev.error ?? ev) as { message?: string; code?: string };
        this.opts.emit({
          type: 'error',
          channelId: this.opts.channelId,
          message: `OpenAI-compatible STT báo lỗi: ${errObj.message || 'không rõ nguyên nhân'}${errObj.code ? ` (${errObj.code})` : ''}`,
          code: errObj.code
        });
        return;
      }
      default:
        return;
    }
  }

  private flushAppend(): void {
    if (this.appendBytes === 0) return;
    const chunk = concatBytes(this.appendChunks);
    this.appendChunks = [];
    this.appendBytes = 0;
    this.sendJson({ type: 'input_audio_buffer.append', audio: Buffer.from(chunk).toString('base64') });
  }

  /** Drops the unfinished partial turn in the translation pipeline. */
  dropPartial(): void {
    this.opts.pipeline.dropPartial();
  }

  /** Forces a commit of buffered audio (OpenAI Realtime profile only; compatible profiles use server VAD). */
  flush(): void {
    if (this.closing) return;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!this.detector) return;
    this.flushAppend();
    this.pendingCommits += 1;
    this.sendJson({ type: 'input_audio_buffer.commit' });
  }

  sendAudio(chunk16k: Uint8Array): void {
    if (this.closing) return;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const step = this.detector ? this.detector.process(chunk16k) : null;

    const resampled = this.resampler.process(chunk16k);
    if (resampled.byteLength > 0) {
      this.sentAudio = true;
      this.appendChunks.push(resampled);
      this.appendBytes += resampled.byteLength;
      if (this.appendBytes >= APPEND_BATCH_BYTES) this.flushAppend();
    }

    if (step?.endpoint) {
      this.flushAppend();
      this.pendingCommits += 1;
      this.sendJson({ type: 'input_audio_buffer.commit' });
    }
  }

  async finish(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.active = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const hadBuffered = this.appendBytes > 0;
      this.flushAppend();
      if (this.detector && this.pendingCommits === 0 && (this.sentAudio || hadBuffered || this.itemDeltas.size > 0)) {
        // Flush whatever is buffered at the end of the meeting.
        this.pendingCommits += 1;
        this.sendJson({ type: 'input_audio_buffer.commit' });
      }
      const started = Date.now();
      while (this.pendingCommits > 0 && Date.now() - started < 2500) {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    }
    await this.opts.pipeline.stop();
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
  }

  closeNow(): void {
    this.closing = true;
    this.active = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.removeAllListeners();
        ws.on('error', () => undefined);
        ws.terminate();
      } catch {
        // ignore
      }
    }
  }
}

export interface OpenAiSttManagerStartOptions {
  channels: { channelId: string; channel: TurnChannel }[];
  profile: OpenAiSttProfile;
  baseUrl: string;
  model: string;
  apiKey: string | null;
  endpointMode: EndpointMode;
  glossary: string[];
  contextText: string;
  translator: TranslatorClient;
  partialTranslation: boolean;
  myLanguage?: string;
  counterpartLanguage?: string;
  asrLanguageMode?: AsrLanguageMode;
  emit: (event: SttEvent) => void;
}

export class OpenAiSttManager {
  private sessions: OpenAiSttSession[] = [];

  async start(opts: OpenAiSttManagerStartOptions): Promise<void> {
    await this.stop();
    const pair = normalizePair({ myLanguage: opts.myLanguage, counterpartLanguage: opts.counterpartLanguage });
    const created: OpenAiSttSession[] = [];
    try {
      for (const ch of opts.channels) {
        const pipeline = new TranslationPipeline({
          channelId: ch.channelId,
          channel: ch.channel,
          provider: 'openai-stt',
          translator: opts.translator,
          partialTranslation: opts.partialTranslation,
          myLanguage: pair.myLanguage,
          counterpartLanguage: pair.counterpartLanguage,
          emit: opts.emit
        });
        const session = new OpenAiSttSession({
          channelId: ch.channelId,
          channel: ch.channel,
          profile: opts.profile,
          baseUrl: opts.baseUrl,
          apiKey: opts.apiKey,
          model: opts.model,
          languageHints: [pair.myLanguage, pair.counterpartLanguage],
          endpointMode: opts.endpointMode,
          glossary: opts.glossary,
          contextText: opts.contextText,
          pipeline,
          emit: opts.emit
        });
        created.push(session);
        opts.emit({ type: 'status', channelId: ch.channelId, status: 'connecting' });
        await session.connect();
      }
    } catch (err) {
      for (const s of created) s.closeNow();
      for (const ch of opts.channels) opts.emit({ type: 'status', channelId: ch.channelId, status: 'closed' });
      throw err;
    }
    this.sessions = created;
  }

  sendAudio(channelId: string, chunk: Uint8Array): void {
    this.sessions.find((s) => s.channelId === channelId)?.sendAudio(chunk);
  }

  flush(): void {
    for (const s of this.sessions) s.flush();
  }

  /** Commits/finalizes the utterance of one channel when it is turned off live. */
  flushChannel(channelId: string): void {
    const session = this.sessions.find((s) => s.channelId === channelId) ?? this.sessions.find((s) => s.channelId.split('-')[0] === channelId);
    if (!session) return;
    session.flush();
    session.dropPartial();
  }

  async stop(): Promise<void> {
    const current = this.sessions;
    this.sessions = [];
    await Promise.allSettled(current.map((s) => s.finish()));
  }

  stopNow(): void {
    const current = this.sessions;
    this.sessions = [];
    for (const s of current) s.closeNow();
  }
}
