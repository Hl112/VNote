import WebSocket from 'ws';
import { DEFAULT_ENGINE_PORT, engineWsUrl } from '../localEngine/engineProtocol';
import type {
  AsrLanguageMode,
  EndpointMode,
  LocalAsrBackend,
  LocalQwenRuntime,
  LocalRuntime,
  SttEvent,
  TurnChannel
} from '../../shared/types';
import { normalizePair, type LanguagePair } from './language';
import { TranslationPipeline } from './translationPipeline';
import type { TranslatorClient } from './translatorClient';
import { cleanSpeakerId } from '../../shared/speakers';

export class LocalAsrError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'LocalAsrError';
    this.code = code;
  }
}

export function resolveEngineSocketUrl(
  runtime: LocalRuntime,
  externalUrl: string,
  enginePort: number = DEFAULT_ENGINE_PORT
): string {
  if (runtime !== 'external') return engineWsUrl(enginePort);
  const raw = (externalUrl || '').trim();
  try {
    const url = new URL(raw);
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new Error('protocol');
    if (!url.pathname || url.pathname === '/') url.pathname = '/ws/transcribe';
    return url.toString();
  } catch {
    throw new LocalAsrError('Engine URL không hợp lệ. Nhập URL dạng ws://127.0.0.1:8765/ws/transcribe.');
  }
}

export interface LocalAsrSessionOptions {
  channelId: string;
  channel: TurnChannel;
  wsUrl: string;
  backend: LocalAsrBackend;
  model: string;
  device: 'cuda' | 'cpu';
  qwenRuntime?: LocalQwenRuntime;
  /** Languages the two channels may use (used as hints for the engine). */
  languageHints?: string[];
  /** Locked ASR language for this channel (when asrLanguageMode === 'fixed'). */
  language?: string;
  /** Ask the engine for speaker labels (diarization) when its speaker model is installed. */
  speakerDiarization?: boolean;
  endpointMode: EndpointMode;
  glossary: string[];
  contextText: string;
  pipeline: TranslationPipeline;
  emit: (event: SttEvent) => void;
  /**
   * Runs before every reconnect attempt (e.g. restart a dead local engine) and may return
   * the WebSocket URL to use for the next connection.
   */
  prepareReconnect?: () => Promise<string | void>;
}

export class LocalAsrSession {
  private ws: WebSocket | null = null;
  private wsUrl: string;
  private active = true;
  private closing = false;
  private everOpened = false;
  private fatal = false;
  private reconnectAttempts = 0;
  private readonly maxReconnectAttempts = 3;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private closedEmitted = false;
  private closeResolvers: (() => void)[] = [];

  constructor(private readonly opts: LocalAsrSessionOptions) {
    this.wsUrl = opts.wsUrl;
  }

  get channelId(): string {
    return this.opts.channelId;
  }

  private buildConfig(): Record<string, unknown> {
    const context: Record<string, unknown> = {};
    if (this.opts.contextText.trim()) context.text = this.opts.contextText.trim();
    if (this.opts.glossary.length > 0) context.terms = this.opts.glossary;
    const config: Record<string, unknown> = {
      type: 'config',
      backend: this.opts.backend,
      model: this.opts.model,
      device: this.opts.device,
      endpointMode: this.opts.endpointMode,
      languageHints: this.opts.languageHints && this.opts.languageHints.length > 0 ? this.opts.languageHints : ['vi', 'en'],
      speakerDiarization: this.opts.speakerDiarization !== false,
      context: Object.keys(context).length > 0 ? context : undefined
    };
    if (this.opts.backend === 'qwen3-asr') config.qwenRuntime = this.opts.qwenRuntime ?? 'transformers';
    if (this.opts.language) config.language = this.opts.language;
    return config;
  }

  connect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(this.wsUrl, { handshakeTimeout: 8000 });
      } catch (err) {
        reject(new LocalAsrError(`Không kết nối được tới engine local: ${err instanceof Error ? err.message : 'lỗi không xác định'}`));
        return;
      }
      this.ws = ws;
      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.everOpened = true;
        this.reconnectAttempts = 0;
        try {
          ws.send(JSON.stringify(this.buildConfig()));
        } catch {
          // close handler will handle it
        }
        settled = true;
        resolve();
      });
      ws.on('message', (data) => {
        if (this.ws !== ws) return;
        this.handleMessage(data.toString());
      });
      ws.on('unexpected-response', (_req, res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        if (!settled) {
          settled = true;
          reject(
            new LocalAsrError(
              `Engine local từ chối kết nối WebSocket (HTTP ${status}). Có thể ứng dụng khác đang chiếm cổng hoặc URL engine không đúng — kiểm tra Cài đặt → Phiên dịch realtime → Local.`,
              `engine_http_${status}`
            )
          );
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
          reject(new LocalAsrError(this.friendlyConnectError(err), err.code));
        }
      });
      ws.on('close', () => {
        if (this.ws !== ws) return;
        this.ws = null;
        for (const r of this.closeResolvers.splice(0)) r();
        if (!settled) {
          settled = true;
          reject(new LocalAsrError('Engine local đóng kết nối trước khi sẵn sàng.'));
          return;
        }
        if (this.closing || !this.active) return;
        if (this.fatal) {
          this.emitClosed();
          return;
        }
        if (!this.everOpened) return;
        this.scheduleReconnect();
      });
    });
  }

  private friendlyConnectError(err: NodeJS.ErrnoException): string {
    const code = err.code ?? '';
    if (code === 'ECONNREFUSED') {
      return 'Không kết nối được tới engine local (bị từ chối kết nối). Nếu dùng engine có sẵn, hãy kiểm tra engine đang chạy và URL.';
    }
    return `Không kết nối được tới engine local${code ? ` (${code})` : ''}.`;
  }

  private scheduleReconnect(): void {
    if (!this.active || this.closing || this.fatal) return;
    if (this.reconnectTimer) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.opts.emit({
        type: 'error',
        channelId: this.opts.channelId,
        message: 'Mất kết nối tới engine local và không thể kết nối lại. Kiểm tra engine rồi bắt đầu lại.',
        code: 'reconnect_failed'
      });
      this.emitClosed();
      return;
    }
    this.reconnectAttempts += 1;
    this.opts.pipeline.dropPartial();
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'reconnecting', message: 'Đang kết nối lại engine local…' });
    const delay = Math.min(6000, 1000 * 2 ** (this.reconnectAttempts - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.active || this.closing) return;
      void (async () => {
        try {
          // A crashed local engine process is restarted here; the WS then waits for its model.
          if (this.opts.prepareReconnect) {
            const nextUrl = await this.opts.prepareReconnect();
            if (typeof nextUrl === 'string' && nextUrl) this.wsUrl = nextUrl;
          }
          if (!this.active || this.closing) return;
          await this.connect();
        } catch {
          if (this.active && !this.closing) this.scheduleReconnect();
        }
      })();
    }, delay);
  }

  private emitClosed(): void {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'closed' });
  }

  private handleMessage(text: string): void {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(ev.type ?? '');
    if (type === 'status') {
      const status = String(ev.status ?? '');
      if (status === 'ready' || status === 'listening') {
        this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'live' });
      } else if (status === 'error') {
        // Fatal load/config failure: the server closes the socket right after this — show the
        // real error and stop instead of retrying in a "connecting" loop.
        if (!this.fatal) {
          this.fatal = true;
          this.opts.emit({
            type: 'error',
            channelId: this.opts.channelId,
            message: String(ev.message ?? 'Engine local báo lỗi.'),
            code: 'local_engine_error'
          });
        }
        this.emitClosed();
      } else if (status === 'loading' || status === 'connecting') {
        this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'connecting', message: String(ev.message ?? '') });
      }
      return;
    }
    if (type === 'partial') {
      const t = typeof ev.text === 'string' ? ev.text : '';
      if (t.trim()) {
        this.opts.pipeline.onPartial(
          t,
          typeof ev.language === 'string' ? ev.language : undefined,
          cleanSpeakerId(ev.speaker)
        );
      }
      return;
    }
    if (type === 'final') {
      const t = typeof ev.text === 'string' ? ev.text : '';
      if (t.trim()) {
        this.opts.pipeline.onFinal(
          t,
          typeof ev.language === 'string' ? ev.language : undefined,
          cleanSpeakerId(ev.speaker)
        );
      }
      return;
    }
    if (type === 'error') {
      const message = String(ev.message ?? 'Engine local báo lỗi.');
      const fatal = ev.fatal === true;
      if (fatal) this.fatal = true;
      this.opts.emit({ type: 'error', channelId: this.opts.channelId, message, code: typeof ev.code === 'string' ? ev.code : undefined });
      if (fatal) this.emitClosed();
    }
  }

  /** Drops the unfinished partial turn in the translation pipeline. */
  dropPartial(): void {
    this.opts.pipeline.dropPartial();
  }

  /** Asks the engine to finish the current utterance and reset its streaming state (used when pausing). */
  flush(): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.closing) return;
    try {
      ws.send(JSON.stringify({ type: 'finalize' }));
    } catch {
      // ignore: pause must never fail because of a socket hiccup
    }
  }

  sendAudio(chunk: Uint8Array): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.closing) return;
    try {
      ws.send(chunk, { binary: true });
    } catch {
      // reconnect handled on close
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
      const closed = new Promise<void>((resolve) => this.closeResolvers.push(resolve));
      try {
        ws.send(JSON.stringify({ type: 'stop' }));
      } catch {
        // ignore
      }
      await Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.ws = null;
    await this.opts.pipeline.stop();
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

export interface LocalAsrManagerStartOptions {
  channels: { channelId: string; channel: TurnChannel }[];
  runtime: LocalRuntime;
  externalUrl: string;
  /** Managed engine port (when runtime != 'external'); defaults to 8765. */
  enginePort?: number;
  backend: LocalAsrBackend;
  model: string;
  device: 'cuda' | 'cpu';
  qwenRuntime?: LocalQwenRuntime;
  myLanguage?: string;
  counterpartLanguage?: string;
  asrLanguageMode?: AsrLanguageMode;
  /** On-device speaker diarization for Local ASR (disabled if false). */
  speakerDetection?: boolean;
  endpointMode: EndpointMode;
  glossary: string[];
  contextText: string;
  translator: TranslatorClient;
  partialTranslation: boolean;
  emit: (event: SttEvent) => void;
  prepareReconnect?: () => Promise<string | void>;
}

export class LocalAsrManager {
  private sessions: LocalAsrSession[] = [];

  async start(opts: LocalAsrManagerStartOptions): Promise<void> {
    await this.stop();
    const wsUrl = resolveEngineSocketUrl(opts.runtime, opts.externalUrl, opts.enginePort);
    const pair: LanguagePair = normalizePair({
      myLanguage: opts.myLanguage,
      counterpartLanguage: opts.counterpartLanguage
    });
    const fixed = (opts.asrLanguageMode ?? 'fixed') === 'fixed';
    const created: LocalAsrSession[] = [];
    try {
      for (const ch of opts.channels) {
        const pipeline = new TranslationPipeline({
          channelId: ch.channelId,
          channel: ch.channel,
          provider: 'local',
          translator: opts.translator,
          partialTranslation: opts.partialTranslation,
          myLanguage: pair.myLanguage,
          counterpartLanguage: pair.counterpartLanguage,
          emit: opts.emit
        });
        const expectedLanguage = ch.channel === 'mic' ? pair.myLanguage : pair.counterpartLanguage;
        const session = new LocalAsrSession({
          channelId: ch.channelId,
          channel: ch.channel,
          wsUrl,
          backend: opts.backend,
          model: opts.model,
          device: opts.device,
          qwenRuntime: opts.qwenRuntime,
          languageHints: [pair.myLanguage, pair.counterpartLanguage],
          language: fixed ? expectedLanguage : undefined,
          speakerDiarization: opts.speakerDetection !== false,
          endpointMode: opts.endpointMode,
          glossary: opts.glossary,
          contextText: opts.contextText,
          pipeline,
          emit: opts.emit,
          prepareReconnect: opts.prepareReconnect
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

  flush(): void {
    for (const s of this.sessions) s.flush();
  }

  /** Finalizes the utterance of one channel (and resets its pipeline partial) when it is turned off live. */
  flushChannel(channelId: string, dropPartial = true): void {
    const session = this.sessions.find((s) => s.channelId === channelId) ?? this.sessions.find((s) => s.channelId.split('-')[0] === channelId);
    if (!session) return;
    session.flush();
    if (dropPartial) session.dropPartial();
  }

  sendAudio(channelId: string, chunk: Uint8Array): void {
    this.sessions.find((s) => s.channelId === channelId)?.sendAudio(chunk);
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
