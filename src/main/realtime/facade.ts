import WebSocket from 'ws';
import { isHttpUrl, normalizeOpenAiBaseUrl } from '../../shared/aiProvider';
import { isOfficialOpenAiBaseUrl } from '../../shared/realtimeConfig';
import {
  DEFAULT_ENGINE_PORT,
  classifyEnginePort,
  engineHealthOk,
  engineHttpBase,
  engineWsUrl
} from '../localEngine/engineProtocol';
import type {
  RealtimeTestRequest,
  RealtimeTestResult,
  SttEvent,
  SttStartRequest,
  SonioxRegion
} from '../../shared/types';
import { LocalEngineError, localProcessManager } from '../localEngine/process';
import { AppAudioCapture } from '../systemAudio';
import { readManifest, runtimeEntry } from '../localEngine/state';
import { SonioxManager } from '../soniox';
import {
  getOpenAiSttKey,
  getSonioxKey,
  loadPrefs
} from '../settings';
import { normalizePair } from './language';
import { LocalAsrError, LocalAsrManager, resolveEngineSocketUrl } from './localAsrManager';
import { OpenAiSttError, OpenAiSttManager } from './openaiSttManager';
import {
  createTranslatorClient,
  resolveTranslatorConfig,
  testTranslator,
  validateTranslatorConfig
} from './translatorClient';

export class RealtimeError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'RealtimeError';
    this.code = code;
  }
}

type ActiveManager =
  | { kind: 'soniox'; manager: SonioxManager }
  | { kind: 'openai-stt'; manager: OpenAiSttManager }
  | { kind: 'local'; manager: LocalAsrManager };

export function isManagedLlamaBaseUrl(baseUrl: string): boolean {
  try {
    const u = new URL(normalizeOpenAiBaseUrl(baseUrl));
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === '8081';
  } catch {
    return false;
  }
}

function splitGlossary(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(text ?? '').split(/[\n,;]+/)) {
    const term = part.trim();
    if (!term) continue;
    if (seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
    if (out.length >= 80) break;
  }
  return out;
}

const SONIOX_API_HOSTS: Record<SonioxRegion, string> = {
  us: 'api.soniox.com',
  eu: 'api.eu.soniox.com',
  jp: 'api.jp.soniox.com',
  in: 'api.in.soniox.com'
};

async function testSonioxKey(key: string, region: SonioxRegion): Promise<{ ok: boolean; message: string }> {
  const host = SONIOX_API_HOSTS[region] ?? SONIOX_API_HOSTS.us;
  try {
    const res = await fetch(`https://${host}/v1/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) return { ok: true, message: 'Kết nối Soniox thành công, khóa hợp lệ.' };
    if (res.status === 401) return { ok: false, message: 'Khóa Soniox không hợp lệ hoặc đã hết hạn.' };
    if (res.status === 403) return { ok: false, message: 'Khóa Soniox không có quyền truy cập API này.' };
    if (res.status === 429) return { ok: false, message: 'Soniox đang giới hạn tần suất, thử lại sau.' };
    return { ok: false, message: `Soniox trả về HTTP ${res.status}.` };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, message: 'Hết thời gian kết nối tới Soniox. Kiểm tra mạng và thử lại.' };
    return { ok: false, message: 'Không kết nối được tới Soniox. Kiểm tra mạng và thử lại.' };
  }
}

function probeWebSocket(url: string, timeoutMs = 3500): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      try {
        ws.terminate();
      } catch {
        // ignore
      }
      resolve({ ok, message });
    };
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, { handshakeTimeout: timeoutMs });
    } catch (err) {
      resolve({ ok: false, message: err instanceof Error ? err.message : 'URL engine không hợp lệ.' });
      return;
    }
    ws.on('open', () => finish(true, 'Kết nối tới engine local thành công.'));
    ws.on('unexpected-response', (_req, res) => {
      const status = res.statusCode ?? 0;
      res.resume();
      finish(
        false,
        status === 403 || status === 401
          ? `Engine local từ chối kết nối WebSocket (HTTP ${status}). Có thể ứng dụng khác đang chiếm cổng hoặc URL engine không đúng.`
          : `Engine local trả về HTTP ${status}.`
      );
    });
    ws.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code ?? '';
      finish(
        false,
        code === 'ECONNREFUSED'
          ? 'Không kết nối được tới engine local (bị từ chối kết nối). Hãy chạy engine trước.'
          : `Không kết nối được tới engine local${code ? ` (${code})` : ''}.`
      );
    });
    setTimeout(() => finish(false, 'Hết thời gian kết nối tới engine local.'), timeoutMs + 200);
  });
}

export class RealtimeFacade {
  private readonly soniox = new SonioxManager();
  private readonly appCapture = new AppAudioCapture();
  private active: ActiveManager | null = null;

  constructor(private readonly emit: (event: SttEvent) => void) {
    this.soniox.setEmitter(emit);
  }

  async start(req: SttStartRequest): Promise<void> {
    await this.stop();
    const prefs = loadPrefs();
    const glossary = splitGlossary(prefs.glossaryText);
    const pair = normalizePair({
      myLanguage: prefs.myLanguage,
      counterpartLanguage: prefs.counterpartLanguage
    });

    if (prefs.realtimeProvider === 'soniox') {
      const key = getSonioxKey();
      if (!key) throw new RealtimeError('Chưa cấu hình khóa Soniox. Mở Cài đặt để nhập khóa hoặc chọn nhà cung cấp khác.', 'missing_key');
      await this.soniox.start(req, key, pair);
      await this.completeStart(req, { kind: 'soniox', manager: this.soniox });
      return;
    }

    // OpenAI-compatible STT and Local both translate through the shared TranslatorClient.
    const translatorConfig = resolveTranslatorConfig(prefs);
    const translatorInvalid = validateTranslatorConfig(translatorConfig);
    if (translatorInvalid) throw new RealtimeError(translatorInvalid, 'translator_not_configured');

    if (translatorConfig.source === 'local' && isManagedLlamaBaseUrl(translatorConfig.baseUrl) && prefs.localRuntime !== 'external') {
      const runtime = prefs.localRuntime === 'wsl' ? 'wsl' : 'windows';
      await localProcessManager.ensureLlamaServer(runtime, prefs.localWslDistro);
    }
    const translator = createTranslatorClient(translatorConfig);

    if (prefs.realtimeProvider === 'openai-stt') {
      const apiKey = getOpenAiSttKey(prefs);
      if (isOfficialOpenAiBaseUrl(prefs.openaiSttBaseUrl) && !apiKey) {
        throw new RealtimeError('Chưa cấu hình khóa OpenAI STT. Nhập khóa trong Cài đặt hoặc dùng profile tương thích OpenAI.', 'missing_key');
      }
      const manager = new OpenAiSttManager();
      try {
        await manager.start({
          channels: req.channels,
          profile: prefs.openaiSttProfile,
          baseUrl: prefs.openaiSttBaseUrl,
          model: prefs.openaiSttModel,
          apiKey,
          endpointMode: req.endpointMode,
          glossary,
          contextText: prefs.contextText,
          translator,
          partialTranslation: prefs.partialTranslation,
          myLanguage: pair.myLanguage,
          counterpartLanguage: pair.counterpartLanguage,
          asrLanguageMode: prefs.asrLanguageMode,
          emit: this.emit
        });
      } catch (err) {
        if (err instanceof OpenAiSttError) throw new RealtimeError(err.message, err.code !== undefined ? String(err.code) : undefined);
        throw err;
      }
      await this.completeStart(req, { kind: 'openai-stt', manager });
      return;
    }

    // Local ASR
    const runtime = prefs.localRuntime;
    const prefQwenRuntime = prefs.localQwenRuntime === 'vllm' ? 'vllm' : 'transformers';
    // vLLM streaming is only supported in WSL2; native Windows always uses the transformers chunked backend.
    const qwenRuntime = runtime === 'windows' ? 'transformers' : prefQwenRuntime;
    let enginePort: number | undefined;
    if (runtime === 'external') {
      resolveEngineSocketUrl('external', prefs.localEngineUrl);
    } else {
      // May pick a different port when 8765 is held by another application.
      enginePort = await localProcessManager.ensureEngine(runtime, prefs.localWslDistro, qwenRuntime);
    }
    const backend = prefs.localAsrBackend;
    const model = backend === 'qwen3-asr' ? prefs.localQwenModel : prefs.localFasterWhisperModel;
    const manager = new LocalAsrManager();
    // If the engine process dies mid-meeting, start it again before reconnecting the WebSocket.
    const prepareReconnect =
      runtime !== 'external'
        ? async () => {
            const port = await localProcessManager.ensureEngine(runtime, prefs.localWslDistro, qwenRuntime);
            return engineWsUrl(port);
          }
        : undefined;
    try {
      await manager.start({
        channels: req.channels,
        runtime,
        externalUrl: prefs.localEngineUrl,
        backend,
        model,
        device: prefs.localAsrDevice,
        qwenRuntime,
        enginePort,
        myLanguage: pair.myLanguage,
        counterpartLanguage: pair.counterpartLanguage,
        asrLanguageMode: prefs.asrLanguageMode,
        speakerDetection: prefs.speakerDetection,
        endpointMode: req.endpointMode,
        glossary,
        contextText: prefs.contextText,
        translator,
        partialTranslation: prefs.partialTranslation,
        emit: this.emit,
        prepareReconnect
      });
    } catch (err) {
      if (err instanceof LocalAsrError) throw new RealtimeError(err.message, err.code);
      if (err instanceof LocalEngineError) throw new RealtimeError(err.message, err.code);
      throw err;
    }
    await this.completeStart(req, { kind: 'local', manager });
  }

  private async completeStart(req: SttStartRequest, active: ActiveManager): Promise<void> {
    this.active = active;
    try {
      this.startSystemAppCapture(req);
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  /** Starts the per-application system audio capture when configured (instead of whole-system loopback). */
  private startSystemAppCapture(req: SttStartRequest): void {
    if (!req.channels.some((c) => c.channel === 'system')) return;
    const prefs = loadPrefs();
    if (prefs.systemAudioSource !== 'app') return;
    const appName = prefs.systemAudioApp.trim();
    if (!appName) {
      throw new RealtimeError('Chưa chọn ứng dụng cần thu âm thanh. Mở Cài đặt → Cuộc họp & âm thanh.', 'system_audio_app');
    }
    try {
      this.appCapture.start(
        appName,
        (chunk) => this.emit({ type: 'audio', channelId: 'system', chunk }),
        (message) => this.emit({ type: 'error', channelId: 'system', message })
      );
    } catch (err) {
      throw new RealtimeError(
        err instanceof Error ? err.message : 'Không bắt đầu được thu âm thanh ứng dụng đã chọn.',
        'system_audio_app'
      );
    }
  }

  sendAudio(channelId: string, chunk: Uint8Array): void {
    if (!this.active) return;
    if (this.active.kind === 'soniox') this.active.manager.sendAudio(channelId, chunk);
    else this.active.manager.sendAudio(channelId, chunk);
  }

  /** Flushes the current utterance on providers that support it (called when the user pauses). */
  flush(): void {
    const current = this.active;
    if (!current) return;
    if (current.kind === 'local') current.manager.flush();
    else if (current.kind === 'openai-stt') current.manager.flush();
  }

  /** Called when the user toggles a channel off/on while a session is running. */
  setChannelEnabled(channelId: string, enabled: boolean): void {
    const current = this.active;
    if (!current || enabled) return;
    if (current.kind === 'local') current.manager.flushChannel(channelId, true);
    else if (current.kind === 'openai-stt') current.manager.flushChannel(channelId);
  }

  async stop(): Promise<void> {
    this.appCapture.stop();
    const current = this.active;
    this.active = null;
    if (!current) return;
    await current.manager.stop();
  }

  stopNow(): void {
    this.appCapture.stop();
    const current = this.active;
    this.active = null;
    if (current) current.manager.stopNow();
    localProcessManager.stopAll();
  }
}

export async function testRealtime(req: RealtimeTestRequest): Promise<RealtimeTestResult> {
  const prefs = loadPrefs();

  let realtime: { ok: boolean; message: string };

  if (req.realtimeProvider === 'soniox') {
    const key = req.sonioxApiKey?.trim() || getSonioxKey();
    if (!key) {
      realtime = { ok: false, message: 'Chưa cấu hình khóa Soniox.' };
    } else {
      realtime = await testSonioxKey(key, req.region ?? prefs.sonioxRegion);
    }
  } else if (req.realtimeProvider === 'openai-stt') {
    const baseUrl = normalizeOpenAiBaseUrl(req.openaiSttBaseUrl ?? prefs.openaiSttBaseUrl);
    const model = (req.openaiSttModel ?? prefs.openaiSttModel).trim();
    const key = req.openaiSttApiKey?.trim() || getOpenAiSttKey(prefs);
    if (!isHttpUrl(baseUrl)) {
      realtime = { ok: false, message: 'Base URL của OpenAI-compatible STT không hợp lệ. Nhập URL http(s) đầy đủ, thường kết thúc bằng /v1.' };
    } else if (!model) {
      realtime = { ok: false, message: 'Chưa nhập tên model STT.' };
    } else if (isOfficialOpenAiBaseUrl(baseUrl) && !key) {
      realtime = { ok: false, message: 'Chưa cấu hình khóa OpenAI STT.' };
    } else {
      try {
        const res = await fetch(`${baseUrl}/models`, {
          headers: key ? { Authorization: `Bearer ${key}` } : undefined,
          signal: AbortSignal.timeout(10000)
        });
        if (res.ok) {
          realtime = { ok: true, message: `Kết nối OpenAI-compatible STT thành công (${new URL(baseUrl).host}).` };
        } else if (res.status === 401) {
          realtime = { ok: false, message: 'Khóa OpenAI STT không hợp lệ hoặc endpoint yêu cầu xác thực (HTTP 401).' };
        } else if (res.status === 404) {
          realtime = { ok: false, message: 'Không tìm thấy endpoint OpenAI-compatible STT (HTTP 404). Kiểm tra Base URL (thường kết thúc bằng /v1).' };
        } else {
          realtime = { ok: false, message: `OpenAI-compatible STT trả về HTTP ${res.status}.` };
        }
      } catch {
        realtime = { ok: false, message: 'Không kết nối được tới OpenAI-compatible STT. Kiểm tra Base URL, mạng hoặc server local.' };
      }
    }
  } else {
    const runtime = req.localRuntime ?? prefs.localRuntime;
    const distro = req.localWslDistro ?? prefs.localWslDistro;
    try {
      if (runtime === 'external') {
        const url = resolveEngineSocketUrl('external', req.localEngineUrl ?? prefs.localEngineUrl);
        realtime = await probeWebSocket(url);
      } else {
        const entry = runtimeEntry(readManifest(), runtime, distro);
        if (!entry.asr) {
          realtime = {
            ok: false,
            message: runtime === 'wsl'
              ? `Engine local (ASR) chưa được cài trong WSL distro “${distro}”. Dùng nút Cài qua WSL hoặc xem Hướng dẫn cài & kết nối.`
              : 'Engine local (ASR) chưa được cài trên Windows. Dùng nút Cài trên Windows hoặc xem Hướng dẫn cài & kết nối.'
          };
        } else {
          const activePort = localProcessManager.getEnginePort();
          let running = false;
          let port = activePort ?? DEFAULT_ENGINE_PORT;
          if (activePort !== null) {
            running = await engineHealthOk(activePort);
          } else {
            // Look for a VNote engine on the default or fallback ports (other apps may hold 8765).
            for (let p = DEFAULT_ENGINE_PORT; p <= DEFAULT_ENGINE_PORT + 25; p++) {
              if ((await classifyEnginePort(p)) === 'ours') {
                port = p;
                running = true;
                break;
              }
            }
          }
          if (running) {
            realtime = { ok: true, message: `Engine local đang chạy và sẵn sàng (${engineHttpBase(port)}).` };
          } else {
            const conflict = await classifyEnginePort(DEFAULT_ENGINE_PORT);
            realtime = {
              ok: true,
              message:
                conflict === 'foreign'
                  ? `Engine local (${runtime === 'wsl' ? `WSL ${distro}` : 'Windows'}) đã cài đặt; cổng ${DEFAULT_ENGINE_PORT} đang được ứng dụng khác sử dụng nên VNote sẽ tự chọn cổng trống khi bắt đầu phiên.`
                  : `Engine local (${runtime === 'wsl' ? `WSL ${distro}` : 'Windows'}) đã cài đặt; engine sẽ tự khởi động khi bắt đầu phiên.`
            };
          }
        }
      }
    } catch (err) {
      realtime = { ok: false, message: err instanceof Error ? err.message : 'Không kiểm tra được engine local.' };
    }
  }

  let translator: { ok: boolean; message: string } | null = null;
  if (req.realtimeProvider !== 'soniox') {
    translator = await testTranslator({
      source: req.translatorSource,
      promptProfile: req.translatorPrompt,
      localBaseUrl: req.translatorLocalBaseUrl,
      localModel: req.translatorLocalModel,
      cloudProtocol: req.translatorCloudProtocol,
      cloudBaseUrl: req.translatorCloudBaseUrl,
      cloudModel: req.translatorCloudModel,
      cloudApiKey: req.translatorCloudApiKey
    });
  }
  return { realtime, translator };
}
