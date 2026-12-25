import WebSocket from 'ws';
import type { ClientRequest } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type {
  EndpointMode,
  LangCode,
  SonioxRegion,
  SttChannelRequest,
  SttEvent,
  SttStartRequest,
  Turn,
  TurnChannel
} from '../shared/types';
import { normalizeLang as normalizeLanguage, normalizePair, resolveTargetLang, type LanguagePair } from './realtime/language';
import { speakerLabel } from '../shared/speakers';

const WS_HOSTS: Record<SonioxRegion, string> = {
  us: 'wss://stt-rt.soniox.com/transcribe-websocket',
  eu: 'wss://stt-rt.eu.soniox.com/transcribe-websocket',
  jp: 'wss://stt-rt.jp.soniox.com/transcribe-websocket',
  in: 'wss://stt-rt.in.soniox.com/transcribe-websocket'
};

const ENDPOINT_TUNING: Record<EndpointMode, { level: number; maxDelayMs: number }> = {
  fast: { level: 2, maxDelayMs: 700 },
  balanced: { level: 1, maxDelayMs: 1000 },
  accurate: { level: 0, maxDelayMs: 1600 }
};

interface RawToken {
  text?: string;
  is_final?: boolean;
  translation_status?: 'none' | 'original' | 'translation' | string;
  language?: string;
  source_language?: string;
  speaker?: string;
  start_ms?: number;
  end_ms?: number;
}

interface RawResult {
  tokens?: RawToken[];
  final_audio_proc_ms?: number;
  total_audio_proc_ms?: number;
  error_code?: string;
  error_message?: string;
  finished?: boolean;
}

export class SonioxConnectError extends Error {
  code?: number | string;
  constructor(message: string, code?: number | string) {
    super(message);
    this.name = 'SonioxConnectError';
    this.code = code;
  }
}

function normLang(code?: string): LangCode {
  return normalizeLanguage(code);
}

function isTranslationToken(t: RawToken): boolean {
  return t.translation_status === 'translation';
}

function friendlyHttpError(status: number): string {
  switch (status) {
    case 401:
      return 'Khóa Soniox không hợp lệ hoặc đã hết hạn. Kiểm tra lại trong Cài đặt.';
    case 402:
      return 'Tài khoản Soniox không đủ số dư hoặc chưa kích hoạt thanh toán.';
    case 403:
      return 'Tài khoản Soniox không có quyền sử dụng API này.';
    case 404:
      return 'Không tìm thấy dịch vụ Soniox theo khu vực đã chọn. Thử đổi khu vực trong Cài đặt.';
    case 429:
      return 'Soniox đang giới hạn tần suất. Vui lòng thử lại sau ít giây.';
    default:
      return `Không kết nối được Soniox (HTTP ${status}).`;
  }
}

function friendlyNetworkError(err: NodeJS.ErrnoException): string {
  const code = err.code ?? '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Không phân giải được tên miền Soniox. Kiểm tra kết nối mạng.';
  if (code === 'ECONNREFUSED') return 'Soniox từ chối kết nối. Kiểm tra tường lửa hoặc mạng của bạn.';
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return 'Hết thời gian kết nối tới Soniox. Kiểm tra mạng và thử lại.';
  return `Lỗi kết nối Soniox${code ? ` (${code})` : ''}. Kiểm tra mạng và thử lại.`;
}

function friendlyServerError(res: RawResult): string {
  const code = res.error_code ?? '';
  const msg = res.error_message ?? '';
  if (/auth|api.?key|unauth/i.test(code)) return 'Khóa Soniox không hợp lệ hoặc đã hết hạn.';
  if (/balance|fund|quota|payment/i.test(code)) return 'Tài khoản Soniox đã hết số dư hoặc vượt hạn mức.';
  return msg || `Soniox báo lỗi${code ? ` (${code})` : ''}.`;
}

/**
 * Groups Soniox tokens (original + streaming translation) of one audio channel into turns.
 * Utterance boundaries come from the special "<end>" / "<fin>" tokens and the `finished` flag.
 */
let builderSequence = 0;

export class TurnBuilder {
  private seq = 0;
  private idPrefix: string;
  private currentId: string | null = null;
  private orig = '';
  private trans = '';
  private src: LangCode | null = null;
  private speakerId: string | undefined;
  private startedAt = 0;
  private lastCommitted: Turn | null = null;
  private lastPartialKey = '';
  private nonFinalOrig: RawToken[] = [];
  private nonFinalTrans: RawToken[] = [];

  constructor(
    private channelId: string,
    private channel: TurnChannel,
    private emit: (event: SttEvent) => void,
    private pair: LanguagePair = normalizePair({})
  ) {
    // Unique per builder instance so reconnects/new sessions never reuse turn ids.
    this.idPrefix = `${channelId}-${++builderSequence}`;
  }

  private startNewIfNeeded(): void {
    if (!this.currentId) {
      this.currentId = `${this.idPrefix}-${++this.seq}`;
      this.startedAt = Date.now();
      this.lastPartialKey = '';
    }
  }

  private buildTurn(snapshot: { orig: string; trans: string; src: LangCode | null; speakerId?: string }, final: boolean): Turn {
    const sourceLang: LangCode = snapshot.src ?? 'other';
    return {
      id: this.currentId as string,
      channelId: this.channelId,
      channel: this.channel,
      speaker: speakerLabel(this.channel, snapshot.speakerId),
      ...(snapshot.speakerId ? { speakerId: snapshot.speakerId } : {}),
      sourceLang,
      targetLang: resolveTargetLang(sourceLang, this.channel, this.pair),
      original: snapshot.orig.trim(),
      translation: snapshot.trans.trim(),
      startedAt: this.startedAt,
      endedAt: final ? Date.now() : undefined,
      status: final ? 'final' : 'partial'
    };
  }

  private appendToLastCommitted(text: string): void {
    const last = this.lastCommitted;
    if (!last) return;
    last.translation = (last.translation + text).trim();
    this.emit({ type: 'update', channelId: this.channelId, turn: { ...last } });
  }

  private handleFinalOriginal(token: RawToken): void {
    const text = token.text ?? '';
    if (!text) return;
    const lang = normLang(token.language);
    const tokenSpeaker = token.speaker ? String(token.speaker) : '';
    let switched = false;
    if (this.currentId && tokenSpeaker && this.speakerId && tokenSpeaker !== this.speakerId) {
      // A different speaker started without an explicit endpoint: close the previous turn first.
      this.commit();
      switched = true;
    }
    if (
      this.currentId &&
      lang !== 'other' &&
      this.src &&
      this.src !== 'other' &&
      lang !== this.src
    ) {
      // The speaker switched language without an endpoint: close the previous segment first.
      // Keep lastCommitted so the previous segment's translation can still be attached to it.
      this.commit();
      switched = true;
    }
    if (!this.currentId) {
      // A genuinely fresh utterance began; late translations no longer belong to the previous turn.
      if (!switched) this.lastCommitted = null;
      this.startNewIfNeeded();
    }
    if ((!this.src || this.src === 'other') && lang !== 'other') this.src = lang;
    if (!this.speakerId && tokenSpeaker) this.speakerId = tokenSpeaker;
    this.orig += text;
  }

  private handleFinalTranslation(token: RawToken): void {
    const text = token.text ?? '';
    if (!text) return;
    const src = normLang(token.source_language);

    if (this.currentId && this.orig && this.src && this.src !== 'other' && src !== 'other' && src !== this.src) {
      // Translation of the previous segment (language switch) keeps streaming after the new segment began.
      if (this.lastCommitted && normLang(this.lastCommitted.sourceLang) === src) {
        this.appendToLastCommitted(text);
        return;
      }
    }

    if (!this.currentId) {
      if (this.lastCommitted && (src === 'other' || normLang(this.lastCommitted.sourceLang) === src)) {
        this.appendToLastCommitted(text);
        return;
      }
      this.lastCommitted = null;
      this.startNewIfNeeded();
      if (!this.src || this.src === 'other') this.src = src;
      this.trans += text;
      return;
    }

    if ((!this.src || this.src === 'other') && src !== 'other') this.src = src;
    if (!this.speakerId && token.speaker) this.speakerId = String(token.speaker);
    this.trans += text;
  }

  private snapshot(includeNonFinal: boolean): { orig: string; trans: string; src: LangCode | null; speakerId?: string; hasContent: boolean } {
    let orig = this.orig;
    let trans = this.trans;
    let src = this.src;
    let speakerId = this.speakerId;
    if (includeNonFinal) {
      for (const t of this.nonFinalOrig) {
        const text = t.text ?? '';
        if (!text) continue;
        orig += text;
        const lang = normLang(t.language);
        if ((!src || src === 'other') && lang !== 'other') src = lang;
        if (!speakerId && t.speaker) speakerId = String(t.speaker);
      }
      for (const t of this.nonFinalTrans) {
        const text = t.text ?? '';
        if (!text) continue;
        const s = normLang(t.source_language);
        if (s === 'other' || !src || src === 'other' || s === src) trans += text;
      }
    }
    return { orig, trans, src, speakerId, hasContent: Boolean(orig.trim() || trans.trim()) };
  }

  private commit(): void {
    if (!this.currentId) {
      this.nonFinalOrig = [];
      this.nonFinalTrans = [];
      return;
    }
    const snap = this.snapshot(true);
    if (!snap.hasContent) {
      this.resetCurrent();
      return;
    }
    const turn = this.buildTurn(snap, true);
    this.lastCommitted = { ...turn };
    this.resetCurrent();
    this.emit({ type: 'commit', channelId: this.channelId, turn });
  }

  private resetCurrent(): void {
    this.currentId = null;
    this.orig = '';
    this.trans = '';
    this.src = null;
    this.speakerId = undefined;
    this.startedAt = 0;
    this.lastPartialKey = '';
    this.nonFinalOrig = [];
    this.nonFinalTrans = [];
  }

  handleResult(res: RawResult): void {
    const rawTokens = Array.isArray(res.tokens) ? res.tokens : [];
    let hasEndpoint = false;
    let hasFinalized = false;
    const tokens: RawToken[] = [];
    for (const t of rawTokens) {
      if (t.text === '<end>') {
        hasEndpoint = true;
        continue;
      }
      if (t.text === '<fin>') {
        hasFinalized = true;
        continue;
      }
      if (!t.text) continue;
      tokens.push(t);
    }

    const finals = tokens.filter((t) => t.is_final);
    this.nonFinalOrig = tokens.filter((t) => !t.is_final && !isTranslationToken(t));
    this.nonFinalTrans = tokens.filter((t) => !t.is_final && isTranslationToken(t));

    for (const t of finals) if (!isTranslationToken(t)) this.handleFinalOriginal(t);
    for (const t of finals) if (isTranslationToken(t)) this.handleFinalTranslation(t);

    const shouldCommit = hasEndpoint || hasFinalized || res.finished === true;
    if (shouldCommit) {
      this.commit();
      return;
    }

    const snap = this.snapshot(true);
    if (!snap.hasContent) return;
    if (!this.currentId) this.startNewIfNeeded();
    const key = `${this.currentId}|${snap.orig.trim()}|${snap.trans.trim()}|${speakerLabel(this.channel, snap.speakerId)}|${snap.src ?? ''}`;
    if (key !== this.lastPartialKey) {
      this.lastPartialKey = key;
      this.emit({ type: 'update', channelId: this.channelId, turn: this.buildTurn(snap, false) });
    }
  }
}

interface SonioxSessionOptions {
  apiKey: string;
  wsUrl: string;
  config: Record<string, unknown>;
  channelId: string;
  channel: TurnChannel;
  pair?: LanguagePair;
  emit: (event: SttEvent) => void;
}

export class SonioxSession {
  private ws: WebSocket | null = null;
  private builder: TurnBuilder;
  private active = true;
  private everOpened = false;
  private finishing = false;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private finishResolve: (() => void) | null = null;
  private finishTimer: NodeJS.Timeout | null = null;
  private closedEmitted = false;

  constructor(private opts: SonioxSessionOptions) {
    this.builder = new TurnBuilder(opts.channelId, opts.channel, opts.emit, opts.pair);
  }

  connect(): Promise<void> {
    return this.openSocket(false);
  }

  private openSocket(isReconnect: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const { apiKey, wsUrl, config, channelId } = this.opts;
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl, {
          headers: { Authorization: `Bearer ${apiKey}` },
          handshakeTimeout: 12000
        });
      } catch (err) {
        reject(new SonioxConnectError(friendlyNetworkError(err as NodeJS.ErrnoException)));
        return;
      }
      this.ws = ws;
      this.builder = new TurnBuilder(channelId, this.opts.channel, this.opts.emit, this.opts.pair);

      ws.on('open', () => {
        if (this.ws !== ws) return;
        try {
          ws.send(JSON.stringify(config));
        } catch {
          // handled by close/error below
        }
        this.everOpened = true;
        this.reconnectAttempts = 0;
        settled = true;
        this.opts.emit({ type: 'status', channelId, status: 'live' });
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
          reject(new SonioxConnectError(friendlyHttpError(status), status));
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
          reject(new SonioxConnectError(friendlyNetworkError(err), err.code));
        }
        // When connected, 'close' follows and handles reconnection.
      });

      ws.on('close', () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!settled) {
          settled = true;
          reject(new SonioxConnectError('Kết nối tới Soniox đã đóng trước khi sẵn sàng.'));
          return;
        }
        if (this.finishing || !this.active) {
          this.resolveFinish();
          return;
        }
        if (!this.everOpened) {
          this.emitClosed('Không kết nối được tới Soniox.');
          return;
        }
        this.scheduleReconnect();
      });
    });
  }

  private scheduleReconnect(): void {
    if (!this.active) return;
    if (this.reconnectAttempts >= 3) {
      this.opts.emit({
        type: 'error',
        channelId: this.opts.channelId,
        message: 'Mất kết nối tới Soniox và không thể kết nối lại. Hãy dừng rồi bắt đầu lại cuộc họp.',
        code: 'reconnect_failed'
      });
      this.emitClosed('Mất kết nối tới Soniox.');
      return;
    }
    this.reconnectAttempts += 1;
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'reconnecting', message: 'Đang kết nối lại…' });
    const delay = 800 * this.reconnectAttempts;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.active) return;
      this.openSocket(true).catch(() => {
        // The socket's 'close' handler normally schedules the next retry; this covers
        // synchronous constructor failures where no socket (and thus no 'close') exists.
        if (this.active && !this.ws && !this.reconnectTimer) this.scheduleReconnect();
      });
    }, delay);
  }

  private handleMessage(text: string): void {
    let res: RawResult;
    try {
      res = JSON.parse(text) as RawResult;
    } catch {
      return;
    }
    if (res.error_code) {
      const message = friendlyServerError(res);
      // Application-level errors (bad config, quota, auth) are not transient: do not reconnect.
      this.active = false;
      this.opts.emit({
        type: 'error',
        channelId: this.opts.channelId,
        message,
        code: res.error_code
      });
      this.emitClosed(message);
      try {
        this.ws?.close();
      } catch {
        // ignore
      }
      return;
    }
    this.builder.handleResult(res);
    if (res.finished) {
      this.resolveFinish();
      try {
        this.ws?.close();
      } catch {
        // ignore
      }
    }
  }

  private resolveFinish(): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const resolve = this.finishResolve;
    this.finishResolve = null;
    resolve?.();
  }

  private emitClosed(message?: string): void {
    if (this.closedEmitted) return;
    this.closedEmitted = true;
    this.opts.emit({ type: 'status', channelId: this.opts.channelId, status: 'closed', message });
  }

  sendAudio(chunk: Uint8Array): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.finishing) return;
    try {
      ws.send(chunk, { binary: true });
    } catch {
      // dropped; reconnection is handled on close
    }
  }

  finalize(): Promise<void> {
    this.active = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.finishing) {
      this.close();
      return Promise.resolve();
    }
    this.finishing = true;
    return new Promise<void>((resolve) => {
      this.finishResolve = resolve;
      this.finishTimer = setTimeout(() => {
        this.finishTimer = null;
        const pending = this.finishResolve;
        this.finishResolve = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
        pending?.();
      }, 2800);
      try {
        // Empty string is the Soniox end-of-audio signal.
        ws.send('');
      } catch {
        this.resolveFinish();
      }
    });
  }

  close(): void {
    this.active = false;
    this.finishing = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.resolveFinish();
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
    this.emitClosed();
  }
}

function splitGlossary(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\n,;]+/)) {
    const term = part.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(term.slice(0, 120));
    if (out.length >= 80) break;
  }
  return out;
}

function buildContext(req: SttStartRequest, channel: TurnChannel): Record<string, unknown> | undefined {
  const { brief } = req;
  const general: { key: string; value: string }[] = [];
  if (brief.userName.trim()) {
    general.push({ key: 'mic_speaker', value: `Người dùng "${brief.userName.trim()}" nói qua micro (kênh mic)` });
  }
  if (brief.counterpartName.trim()) {
    general.push({ key: 'system_speaker', value: `Đối tác "${brief.counterpartName.trim()}" nghe qua âm thanh cuộc họp (kênh hệ thống)` });
  }
  const parts: string[] = [];
  if (brief.contextText.trim()) parts.push(brief.contextText.trim());
  if (brief.glossary.length > 0) parts.push(`Thuật ngữ, tên riêng cần viết đúng: ${brief.glossary.join(', ')}.`);
  const context: Record<string, unknown> = {};
  if (general.length > 0) context.general = general;
  if (parts.length > 0) context.text = parts.join('\n');
  if (brief.glossary.length > 0) context.terms = brief.glossary;
  if (channel === 'mic' && brief.userName.trim()) {
    context.general = [...general, { key: 'channel', value: `Kênh này là micro của ${brief.userName.trim()}` }];
  } else if (channel === 'system' && brief.counterpartName.trim()) {
    context.general = [...general, { key: 'channel', value: `Kênh này là âm thanh phát ra từ cuộc họp của ${brief.counterpartName.trim()}` }];
  }
  return Object.keys(context).length > 0 ? context : undefined;
}

function buildSessionConfig(req: SttStartRequest, channel: TurnChannel, pair: LanguagePair): Record<string, unknown> {
  const tuning = ENDPOINT_TUNING[req.endpointMode] ?? ENDPOINT_TUNING.balanced;
  const config: Record<string, unknown> = {
    model: 'stt-rt-v6',
    language_hints: [pair.myLanguage, pair.counterpartLanguage],
    enable_language_identification: true,
    enable_speaker_diarization: true,
    enable_endpoint_detection: true,
    endpoint_latency_adjustment_level: tuning.level,
    max_endpoint_delay_ms: tuning.maxDelayMs,
    audio_format: 'pcm_s16le',
    sample_rate: 16000,
    num_channels: 1,
    translation: {
      type: 'two_way',
      language_a: pair.myLanguage,
      language_b: pair.counterpartLanguage
    }
  };
  const context = buildContext(req, channel);
  if (context) config.context = context;
  return config;
}

export class SonioxManager {
  private sessions = new Map<string, SonioxSession>();
  private emit: (event: SttEvent) => void = () => undefined;

  setEmitter(emit: (event: SttEvent) => void): void {
    this.emit = emit;
  }

  async start(req: SttStartRequest, apiKey: string, pairInput?: Partial<LanguagePair>): Promise<void> {
    if (req.channels.length === 0) {
      throw new SonioxConnectError('Chưa chọn nguồn âm thanh nào.');
    }
    if (!apiKey.trim()) {
      throw new SonioxConnectError('Chưa cấu hình khóa Soniox. Mở Cài đặt để nhập khóa.', 'missing_key');
    }
    await this.stop();
    const pair = normalizePair(pairInput);
    const wsUrl = process.env.VNOTE_SONIOX_WS_URL?.trim() || WS_HOSTS[req.region] || WS_HOSTS.us;
    const glossary = splitGlossary(req.brief.glossary.join('\n'));
    const normalizedReq: SttStartRequest = { ...req, brief: { ...req.brief, glossary } };
    const created: { channelId: string; session: SonioxSession }[] = [];

    try {
      for (const ch of req.channels as SttChannelRequest[]) {
        this.emit({ type: 'status', channelId: ch.channelId, status: 'connecting' });
        const session = new SonioxSession({
          apiKey,
          wsUrl,
          config: buildSessionConfig(normalizedReq, ch.channel, pair),
          channelId: ch.channelId,
          channel: ch.channel,
          pair,
          emit: (event) => this.emit(event)
        });
        created.push({ channelId: ch.channelId, session });
        await session.connect();
      }
    } catch (err) {
      for (const { session } of created) session.close();
      for (const { channelId } of created) {
        this.emit({ type: 'status', channelId, status: 'closed' });
      }
      throw err;
    }
    for (const { channelId, session } of created) this.sessions.set(channelId, session);
  }

  sendAudio(channelId: string, chunk: Uint8Array): void {
    this.sessions.get(channelId)?.sendAudio(chunk);
  }

  async stop(): Promise<void> {
    const current = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(current.map((s) => s.finalize()));
  }

  stopNow(): void {
    const current = [...this.sessions.values()];
    this.sessions.clear();
    for (const s of current) s.close();
  }
}
